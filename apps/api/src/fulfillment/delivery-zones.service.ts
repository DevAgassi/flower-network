import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { asc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { LocationsService } from '../locations/locations.service.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import {
  type DeliveryZoneRow,
  deliveryZones,
  shippingRates,
} from './fulfillment.schema.js';
import {
  type GeoPoint,
  type ShippingOption,
  shippingOptions,
  type ZoneRule,
} from './shipping-options.js';

/**
 * Delivery zones of the stores and the delivery options computed from them
 * (FUL-02, ADR-8). Zones are read and replaced as a whole set per store.
 */
@Injectable()
export class DeliveryZonesService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly locations: LocationsService,
    private readonly moneySources: MoneySourceRegistry,
  ) {}

  onModuleInit(): void {
    // Zone prices and frozen rate costs are amounts in the network currency.
    this.moneySources.register('fulfillment', async () => {
      const zones = await this.db
        .select({ one: sql<number>`1` })
        .from(deliveryZones)
        .where(
          or(gt(deliveryZones.cost, 0n), gt(deliveryZones.minOrderTotal, 0n)),
        )
        .limit(1);
      if (zones.length) return true;
      const rates = await this.db
        .select({ one: sql<number>`1` })
        .from(shippingRates)
        .where(gt(shippingRates.cost, 0n))
        .limit(1);
      return rates.length > 0;
    });
  }

  /** The store's zones, smallest radius first; `404` unknown location. */
  async list(locationId: string): Promise<DeliveryZoneRow[]> {
    if (!(await this.locations.geo(locationId))) throw locationNotFound();
    return this.zonesOf(this.db, locationId);
  }

  /** Zones of several stores, smallest radius first, for the public price list (CNT-03). */
  async ofStores(
    locationIds: readonly string[],
  ): Promise<Map<string, DeliveryZoneRow[]>> {
    if (!locationIds.length) return new Map();
    const rows = await this.db
      .select()
      .from(deliveryZones)
      .where(inArray(deliveryZones.locationId, [...locationIds]))
      .orderBy(asc(deliveryZones.radiusM));
    const byStore = new Map<string, DeliveryZoneRow[]>();
    for (const zone of rows) {
      const own = byStore.get(zone.locationId);
      if (own) own.push(zone);
      else byStore.set(zone.locationId, [zone]);
    }
    return byStore;
  }

  /**
   * Replaces the store's zones with `zones` (validated by the contract:
   * unique radii, at most `MAX_DELIVERY_ZONES`). `404` unknown location,
   * `409` for a warehouse. Placed orders keep their frozen rates.
   */
  async replace(
    locationId: string,
    zones: readonly ZoneRule[],
  ): Promise<DeliveryZoneRow[]> {
    return this.db.transaction(async (tx) => {
      const geo = await this.locations.geo(locationId, tx);
      if (!geo) throw locationNotFound();
      if (geo.kind !== 'store') {
        throw new ConflictException('Only a store can have delivery zones');
      }
      // Serializes concurrent replacements of the same store's set.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`delivery_zones:${locationId}`}))`,
      );
      await tx
        .delete(deliveryZones)
        .where(eq(deliveryZones.locationId, locationId));
      if (zones.length) {
        await tx.insert(deliveryZones).values(
          zones.map((z) => ({
            locationId,
            radiusM: z.radiusM,
            cost: z.cost,
            minOrderTotal: z.minOrderTotal,
          })),
        );
      }
      return this.zonesOf(tx, locationId);
    });
  }

  /**
   * Delivery options of the store for a point, one per method: pickup is
   * free, courier is priced by the zone or refused with a reason.
   * `goodsTotal` is the lines after discounts, without delivery. Reads in
   * `db`, the caller's transaction at checkout.
   */
  async options(
    db: Database | Transaction,
    input: { locationId: string; point?: GeoPoint; goodsTotal: bigint },
  ): Promise<ShippingOption[]> {
    const geo = await this.locations.geo(input.locationId, db);
    const zones = await this.zonesOf(db, input.locationId);
    return shippingOptions({
      zones,
      store: geo?.kind === 'store' ? geo.point : null,
      point: input.point,
      goodsTotal: input.goodsTotal,
    });
  }

  private zonesOf(
    db: Database | Transaction,
    locationId: string,
  ): Promise<DeliveryZoneRow[]> {
    return db
      .select()
      .from(deliveryZones)
      .where(eq(deliveryZones.locationId, locationId))
      .orderBy(asc(deliveryZones.radiusM));
  }
}

const locationNotFound = () => new NotFoundException('Location not found');
