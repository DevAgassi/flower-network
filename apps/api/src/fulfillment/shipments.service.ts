import { Injectable } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.module.js';
import { DeliverySlotsService } from './delivery-slots.service.js';
import {
  type ShipmentMethod,
  type ShipmentRow,
  type ShippingRateRow,
  shipments,
  shippingRates,
} from './fulfillment.schema.js';
import { StateChanges } from '../state-changes/state-changes.service.js';
import type { AvailableShippingOption, GeoPoint } from './shipping-options.js';
import {
  nextShipmentState,
  type ShipmentEvent,
} from './shipment-state-machine.js';

/** What placing an order needs to create its shipment. */
export interface NewShipment {
  orderId: string;
  locationId: string;
  method: ShipmentMethod;
  /** Required for `courier`, ignored for `pickup`. */
  address?: string;
  /** The delivery point; required for `courier`, ignored for `pickup`. */
  point?: GeoPoint;
  /**
   * The available options computed at checkout; stored as the shipment's
   * rates, the one of `method` selected. Must contain `method`.
   */
  rates: readonly AvailableShippingOption[];
  /**
   * The delivery slot booked for this shipment (courier only); its window is
   * copied onto the shipment. The caller books it, in the same transaction.
   */
  slot?: { id: string; startsAt: Date; endsAt: Date };
  /** Who receives the order when it is not the contact (FUL-04). */
  recipient?: { name: string; phone: string };
  /** Text of the greeting card (FUL-04). */
  cardMessage?: string;
  /** Do not tell the recipient who sent the order; needs `recipient`. */
  isAnonymous?: boolean;
}

/** A new shipment with its frozen rates. */
export interface CreatedShipment {
  shipment: ShipmentRow;
  rates: ShippingRateRow[];
  selectedRate: ShippingRateRow;
}

/** Result of applying an event: the updated row, or the refused one. */
export type ShipmentApplyResult =
  | { applied: true; shipment: ShipmentRow }
  | { applied: false; shipment: ShipmentRow };

/**
 * Shipments of orders (FUL-01) with their frozen rates (FUL-02). Every method runs in the caller's
 * transaction: the orders module creates the shipment while placing and moves
 * it while transitioning the order, so both commit together.
 */
@Injectable()
export class ShipmentsService {
  constructor(
    private readonly deliverySlots: DeliverySlotsService,
    private readonly stateChanges: StateChanges,
  ) {}

  /**
   * Inserts the order's shipment, `pending`, with its rates; the rate of the
   * chosen method is selected and its cost is what the order charges.
   */
  async create(tx: Transaction, input: NewShipment): Promise<CreatedShipment> {
    const courier = input.method === 'courier';
    if (courier && (!input.address || !input.point)) {
      throw new Error('A courier shipment needs an address and a point');
    }
    if (!input.rates.some((r) => r.method === input.method)) {
      throw new Error(`No ${input.method} rate to select`);
    }
    if (input.slot && !courier) {
      throw new Error('Only a courier shipment can hold a delivery slot');
    }
    if (input.isAnonymous && !input.recipient) {
      throw new Error('An anonymous shipment needs a recipient');
    }
    const [shipment] = await tx
      .insert(shipments)
      .values({
        orderId: input.orderId,
        locationId: input.locationId,
        method: input.method,
        deliveryAddress: courier ? input.address! : null,
        deliveryLatitude: courier ? input.point!.latitude : null,
        deliveryLongitude: courier ? input.point!.longitude : null,
        deliverySlotId: input.slot?.id ?? null,
        slotStart: input.slot?.startsAt ?? null,
        slotEnd: input.slot?.endsAt ?? null,
        recipientName: input.recipient?.name ?? null,
        recipientPhone: input.recipient?.phone ?? null,
        cardMessage: input.cardMessage ?? null,
        isAnonymous: input.isAnonymous ?? false,
      })
      .returning();
    await this.stateChanges.record(tx, {
      orderId: input.orderId,
      entityType: 'shipment',
      entityId: shipment!.id,
      field: 'state',
      previousState: null,
      nextState: shipment!.state,
      event: null,
      userId: null,
    });
    const rates = await tx
      .insert(shippingRates)
      .values(
        input.rates.map((r) => ({
          shipmentId: shipment!.id,
          method: r.method,
          cost: r.cost,
          isSelected: r.method === input.method,
          zoneRadiusM: r.method === 'courier' ? r.zoneRadiusM : null,
          distanceM: r.method === 'courier' ? r.distanceM : null,
        })),
      )
      .returning();
    return {
      shipment: shipment!,
      rates,
      selectedRate: rates.find((r) => r.isSelected)!,
    };
  }

  /**
   * Locks the order's shipment and applies `event`. Refused (wrong state or
   * method) → `{ applied: false }` with the unchanged row, so the caller can
   * explain it in its own terms. `actor` (the staff user, or `null`) goes to
   * the history row. Throws when the order has no shipment: every
   * order gets one at placement.
   */
  async apply(
    tx: Transaction,
    orderId: string,
    event: ShipmentEvent,
    actor: string | null,
  ): Promise<ShipmentApplyResult> {
    const [shipment] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.orderId, orderId))
      .for('update');
    if (!shipment) throw new Error(`Order ${orderId} has no shipment`);
    const to = nextShipmentState(shipment.state, shipment.method, event);
    if (!to) return { applied: false, shipment };
    const [updated] = await tx
      .update(shipments)
      .set({ state: to })
      .where(eq(shipments.id, shipment.id))
      .returning();
    await this.stateChanges.record(tx, {
      orderId,
      entityType: 'shipment',
      entityId: shipment.id,
      field: 'state',
      previousState: shipment.state,
      nextState: to,
      event,
      userId: actor,
    });
    if (to === 'cancelled' && shipment.deliverySlotId) {
      await this.deliverySlots.release(tx, shipment.deliverySlotId);
    }
    return { applied: true, shipment: updated! };
  }

  /** The shipment method of each order, for lists; orders without one are absent. */
  async methodsForOrders(
    db: Database | Transaction,
    orderIds: readonly string[],
  ): Promise<Map<string, ShipmentMethod>> {
    if (!orderIds.length) return new Map();
    const rows = await db
      .select({ orderId: shipments.orderId, method: shipments.method })
      .from(shipments)
      .where(inArray(shipments.orderId, [...orderIds]));
    return new Map(rows.map((r) => [r.orderId, r.method]));
  }

  /** Recipient data of each order's shipment (POS-05); orders without one are absent. */
  async recipientsForOrders(
    db: Database | Transaction,
    orderIds: readonly string[],
  ): Promise<
    Map<
      string,
      {
        recipientName: string | null;
        recipientPhone: string | null;
        isAnonymous: boolean;
      }
    >
  > {
    if (!orderIds.length) return new Map();
    const rows = await db
      .select({
        orderId: shipments.orderId,
        recipientName: shipments.recipientName,
        recipientPhone: shipments.recipientPhone,
        isAnonymous: shipments.isAnonymous,
      })
      .from(shipments)
      .where(inArray(shipments.orderId, [...orderIds]));
    return new Map(rows.map((r) => [r.orderId, r]));
  }

  /**
   * Method, slot window and recipient of each order's shipment (POS-03);
   * orders without a shipment are absent.
   */
  async queueDataForOrders(
    db: Database | Transaction,
    orderIds: readonly string[],
  ): Promise<
    Map<
      string,
      {
        method: ShipmentMethod;
        slotStart: Date | null;
        slotEnd: Date | null;
        recipientName: string | null;
        isAnonymous: boolean;
      }
    >
  > {
    if (!orderIds.length) return new Map();
    const rows = await db
      .select({
        orderId: shipments.orderId,
        method: shipments.method,
        slotStart: shipments.slotStart,
        slotEnd: shipments.slotEnd,
        recipientName: shipments.recipientName,
        isAnonymous: shipments.isAnonymous,
      })
      .from(shipments)
      .where(inArray(shipments.orderId, [...orderIds]));
    return new Map(rows.map(({ orderId, ...r }) => [orderId, r]));
  }

  /**
   * Ids of the orders whose pickup shipment at the store has a recipient
   * matching the search (POS-05): `namePattern` is an `ilike` pattern for the
   * name, `phoneDigits` (when given) is contained in the digits of the phone.
   */
  async pickupOrderIdsByRecipient(
    db: Database | Transaction,
    input: {
      locationId: string;
      namePattern: string;
      phoneDigits?: string;
    },
  ): Promise<string[]> {
    const rows = await db
      .select({ orderId: shipments.orderId })
      .from(shipments)
      .where(
        and(
          eq(shipments.locationId, input.locationId),
          eq(shipments.method, 'pickup'),
          or(
            sql`${shipments.recipientName} ilike ${input.namePattern}`,
            input.phoneDigits
              ? sql`regexp_replace(${shipments.recipientPhone}, '\\D', '', 'g') like ${`%${input.phoneDigits}%`}`
              : undefined,
          ),
        ),
      );
    return rows.map((r) => r.orderId);
  }

  /**
   * The order's shipment with its selected rate; throws when either is
   * missing (every order gets both at placement or by the FUL-02 backfill).
   */
  async forOrder(
    db: Database | Transaction,
    orderId: string,
  ): Promise<{ shipment: ShipmentRow; selectedRate: ShippingRateRow }> {
    const [row] = await db
      .select({ shipment: shipments, selectedRate: shippingRates })
      .from(shipments)
      .leftJoin(
        shippingRates,
        and(
          eq(shippingRates.shipmentId, shipments.id),
          eq(shippingRates.isSelected, true),
        ),
      )
      .where(eq(shipments.orderId, orderId));
    if (!row) throw new Error(`Order ${orderId} has no shipment`);
    if (!row.selectedRate) {
      throw new Error(`Shipment ${row.shipment.id} has no selected rate`);
    }
    return { shipment: row.shipment, selectedRate: row.selectedRate };
  }
}
