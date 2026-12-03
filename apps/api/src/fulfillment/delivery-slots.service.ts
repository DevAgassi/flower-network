import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { LocationsService } from '../locations/locations.service.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  computeSlots,
  findWindow,
  type ScheduleWindow,
  type Slot,
  SLOT_HORIZON_DAYS,
} from './delivery-slots.js';
import {
  type DeliveryScheduleRow,
  deliverySchedule,
  type DeliverySlotRow,
  deliverySlots,
} from './fulfillment.schema.js';

const DAY_MS = 86_400_000;

/**
 * Weekly delivery schedules of the stores and the slots computed from them
 * (FUL-03). A slot becomes a `delivery_slots` row when first booked or when
 * staff override its capacity; listing never writes.
 */
@Injectable()
export class DeliverySlotsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly locations: LocationsService,
    private readonly settings: SettingsService,
  ) {}

  /** The store's weekly windows, by weekday then start; `404` unknown location. */
  async schedule(locationId: string): Promise<DeliveryScheduleRow[]> {
    if (!(await this.locations.geo(locationId))) throw locationNotFound();
    return this.scheduleOf(this.db, locationId);
  }

  /**
   * Replaces the store's schedule with `windows` (validated by the contract:
   * no overlap within a weekday, at most 12 per weekday). `404` unknown
   * location, `409` for a warehouse. Placed orders keep their slot copy.
   */
  async replaceSchedule(
    locationId: string,
    windows: readonly ScheduleWindow[],
  ): Promise<DeliveryScheduleRow[]> {
    return this.db.transaction(async (tx) => {
      const geo = await this.locations.geo(locationId, tx);
      if (!geo) throw locationNotFound();
      if (geo.kind !== 'store') {
        throw new ConflictException(
          'Only a store can have a delivery schedule',
        );
      }
      // Serializes concurrent replacements of the same store's schedule.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`delivery_schedule:${locationId}`}))`,
      );
      await tx
        .delete(deliverySchedule)
        .where(eq(deliverySchedule.locationId, locationId));
      if (windows.length) {
        await tx.insert(deliverySchedule).values(
          windows.map((w) => ({
            locationId,
            weekday: w.weekday,
            startsAt: w.startsAt,
            endsAt: w.endsAt,
            capacity: w.capacity,
          })),
        );
      }
      return this.scheduleOf(tx, locationId);
    });
  }

  async hasSchedule(
    db: Database | Transaction,
    locationId: string,
  ): Promise<boolean> {
    const rows = await db
      .select({ one: sql<number>`1` })
      .from(deliverySchedule)
      .where(eq(deliverySchedule.locationId, locationId))
      .limit(1);
    return rows.length > 0;
  }

  /** Staff view of `slots`; `404` unknown location. */
  async upcoming(locationId: string): Promise<Slot[]> {
    if (!(await this.locations.geo(locationId))) throw locationNotFound();
    return this.slots(this.db, locationId);
  }

  /**
   * The store's slots for the next `SLOT_HORIZON_DAYS` local dates, past-lead
   * ones left out. Empty for a store without a schedule.
   */
  async slots(
    db: Database | Transaction,
    locationId: string,
    now = new Date(),
  ): Promise<Slot[]> {
    const schedule = await this.scheduleOf(db, locationId);
    if (!schedule.length) return [];
    const [{ timeZone }, rows] = await Promise.all([
      this.settings.get(),
      db
        .select()
        .from(deliverySlots)
        .where(
          and(
            eq(deliverySlots.locationId, locationId),
            gte(deliverySlots.startsAt, now),
            lt(
              deliverySlots.startsAt,
              new Date(now.getTime() + (SLOT_HORIZON_DAYS + 1) * DAY_MS),
            ),
          ),
        ),
    ]);
    return computeSlots({ schedule, rows, timeZone, now });
  }

  /**
   * Sets (or, with `null`, clears) the capacity of one date's slot. The start
   * must be a schedule window; the lead time does not apply to staff, but a
   * past slot is refused with `409`. Existing bookings are kept.
   */
  async overrideCapacity(
    locationId: string,
    startsAt: Date,
    capacity: number | null,
    now = new Date(),
  ): Promise<Slot> {
    return this.db.transaction(async (tx) => {
      const geo = await this.locations.geo(locationId, tx);
      if (!geo) throw locationNotFound();
      if (geo.kind !== 'store') {
        throw new ConflictException('Only a store can have delivery slots');
      }
      const schedule = await this.scheduleOf(tx, locationId);
      const { timeZone } = await this.settings.get();
      const found = findWindow(schedule, timeZone, startsAt, now, 0);
      if (found === 'unknown') throw new NotFoundException('No such slot');
      if (found === 'too_late') {
        throw new ConflictException('This delivery slot has already started');
      }
      const [row] = await tx
        .insert(deliverySlots)
        .values({
          locationId,
          startsAt: found.startsAt,
          endsAt: found.endsAt,
          capacity,
        })
        .onConflictDoUpdate({
          target: [deliverySlots.locationId, deliverySlots.startsAt],
          set: { capacity },
        })
        .returning();
      return toSlot(row!, found.scheduleCapacity);
    });
  }

  /**
   * Takes one place of the slot starting at `slotStart`, in the order's
   * transaction. `409` when the start is not a schedule window, is inside the
   * lead time, or the slot is full. The conditional update serializes
   * concurrent placements on the row lock, so a slot is never overbooked.
   */
  async book(
    tx: Transaction,
    locationId: string,
    slotStart: Date,
    now = new Date(),
  ): Promise<DeliverySlotRow> {
    const schedule = await this.scheduleOf(tx, locationId);
    const { timeZone } = await this.settings.get();
    const found = findWindow(schedule, timeZone, slotStart, now);
    if (found === 'unknown') {
      throw new ConflictException('No such delivery slot');
    }
    if (found === 'too_late') {
      throw new ConflictException('This delivery slot is too soon to book');
    }
    await tx
      .insert(deliverySlots)
      .values({
        locationId,
        startsAt: found.startsAt,
        endsAt: found.endsAt,
      })
      .onConflictDoNothing({
        target: [deliverySlots.locationId, deliverySlots.startsAt],
      });
    const [row] = await tx
      .update(deliverySlots)
      .set({ booked: sql`${deliverySlots.booked} + 1` })
      .where(
        and(
          eq(deliverySlots.locationId, locationId),
          eq(deliverySlots.startsAt, found.startsAt),
          sql`${deliverySlots.booked} < coalesce(${deliverySlots.capacity}, ${found.scheduleCapacity})`,
        ),
      )
      .returning();
    if (!row) throw new ConflictException('This delivery slot is full');
    return row;
  }

  /** Gives back one place of the slot (a cancelled shipment). */
  async release(tx: Transaction, slotId: string): Promise<void> {
    await tx
      .update(deliverySlots)
      .set({ booked: sql`${deliverySlots.booked} - 1` })
      .where(
        and(eq(deliverySlots.id, slotId), sql`${deliverySlots.booked} > 0`),
      );
  }

  private scheduleOf(
    db: Database | Transaction,
    locationId: string,
  ): Promise<DeliveryScheduleRow[]> {
    return db
      .select()
      .from(deliverySchedule)
      .where(eq(deliverySchedule.locationId, locationId))
      .orderBy(asc(deliverySchedule.weekday), asc(deliverySchedule.startsAt));
  }
}

function toSlot(row: DeliverySlotRow, scheduleCapacity: number): Slot {
  const capacity = row.capacity ?? scheduleCapacity;
  return {
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    capacity,
    booked: row.booked,
    overridden: row.capacity !== null,
    available: row.booked < capacity,
  };
}

const locationNotFound = () => new NotFoundException('Location not found');
