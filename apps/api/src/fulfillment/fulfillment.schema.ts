import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  type AnyPgColumn,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { locations } from '../locations/locations.schema.js';
import { orders } from '../orders/orders.schema.js';

/** How an order reaches the customer. */
export const shipmentMethod = pgEnum('shipment_method', ['pickup', 'courier']);

/**
 * State of a shipment (docs/modules/fulfillment/shipments.md). `ready` is a pickup waiting at the
 * store, `shipped` a courier delivery on its way; `delivered` only leads to
 * `returned` (ORD-04); `cancelled` and `returned` are terminal. Changed only through the shipment machine.
 */
export const shipmentState = pgEnum('shipment_state', [
  'pending',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
]);

/**
 * How an order leaves its store (FUL-01): picked up or delivered by courier.
 * One shipment per order (ADR-2), assembled by the order's store; its
 * delivery options are `shipping_rates` (FUL-02); a courier shipment may hold
 * a booked delivery slot (FUL-03) and keeps a copy of its window. It also
 * holds the recipient, the greeting card and the anonymity flag (FUL-04),
 * written at placement and never changed. Never deleted, like orders.
 */
export const shipments = pgTable(
  'shipments',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    /** The store that assembles the order; equals the order's store. */
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    method: shipmentMethod('method').notNull(),
    state: shipmentState('state').notNull().default('pending'),
    /** Where the courier delivers; null for a pickup. */
    deliveryAddress: varchar('delivery_address', { length: 500 }),
    /**
     * WGS 84 point of the delivery address (FUL-02), used for the zone check.
     * Courier only; null on courier shipments placed before FUL-02.
     */
    deliveryLatitude: doublePrecision('delivery_latitude'),
    deliveryLongitude: doublePrecision('delivery_longitude'),
    /** The booked delivery slot (courier, FUL-03); null without a schedule. */
    deliverySlotId: uuid('delivery_slot_id').references(
      (): AnyPgColumn => deliverySlots.id,
    ),
    /** Copy of the slot window, kept when the schedule changes later. */
    slotStart: timestamp('slot_start', { withTimezone: true }),
    slotEnd: timestamp('slot_end', { withTimezone: true }),
    /** Who receives the order when it is not the contact (FUL-04); both or neither. */
    recipientName: varchar('recipient_name', { length: 200 }),
    recipientPhone: varchar('recipient_phone', { length: 32 }),
    /** Text of the greeting card; null without a card. */
    cardMessage: varchar('card_message', { length: 500 }),
    /** Do not tell the recipient who sent the order; needs a recipient. */
    isAnonymous: boolean('is_anonymous').notNull().default(false),
    publicMetadata: jsonb('public_metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    privateMetadata: jsonb('private_metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // ADR-2: one fulfilling store, one shipment per order.
    uniqueIndex('shipments_order_id_unique').on(t.orderId),
    index('shipments_location_id_idx').on(t.locationId),
    check(
      'shipments_delivery_address',
      sql`(${t.method} = 'courier') = (${t.deliveryAddress} is not null) and coalesce(length(trim(${t.deliveryAddress})), 1) > 0`,
    ),
    check(
      'shipments_recipient',
      sql`(${t.recipientName} is null) = (${t.recipientPhone} is null) and coalesce(length(trim(${t.recipientName})), 1) > 0 and coalesce(length(trim(${t.recipientPhone})), 1) > 0 and coalesce(length(trim(${t.cardMessage})), 1) > 0 and (not ${t.isAnonymous} or ${t.recipientName} is not null)`,
    ),
    index('shipments_delivery_slot_id_idx').on(t.deliverySlotId),
    check(
      'shipments_slot',
      sql`(${t.deliverySlotId} is null) = (${t.slotStart} is null) and (${t.slotStart} is null) = (${t.slotEnd} is null) and (${t.method} = 'courier' or ${t.slotStart} is null) and (${t.slotStart} is null or ${t.slotStart} < ${t.slotEnd})`,
    ),
    check(
      'shipments_delivery_point',
      sql`(${t.deliveryLatitude} is null) = (${t.deliveryLongitude} is null) and (${t.method} = 'courier' or ${t.deliveryLatitude} is null) and coalesce(${t.deliveryLatitude}, 0) between -90 and 90 and coalesce(${t.deliveryLongitude}, 0) between -180 and 180`,
    ),
  ],
);

const money = (name: string) => bigint(name, { mode: 'bigint' }).notNull();

/**
 * A delivery zone of a store (FUL-02, ADR-8): a radius band around the store.
 * An address belongs to the smallest zone whose radius covers it; a store
 * without zones does not deliver. Replaced as a whole set, so placed orders
 * copy what they need into `shipping_rates` instead of referencing a zone.
 */
export const deliveryZones = pgTable(
  'delivery_zones',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    /** Outer radius, straight-line meters from the store. */
    radiusM: integer('radius_m').notNull(),
    /** Delivery cost, minor units of the network currency. */
    cost: money('cost'),
    /** Goods total (lines after discounts) needed for delivery to this zone. */
    minOrderTotal: money('min_order_total').default(sql`0`),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('delivery_zones_location_radius_unique').on(
      t.locationId,
      t.radiusM,
    ),
    check('delivery_zones_radius', sql`${t.radiusM} between 1 and 100000`),
    check('delivery_zones_cost', sql`${t.cost} >= 0`),
    check('delivery_zones_min_order_total', sql`${t.minOrderTotal} >= 0`),
  ],
);

/**
 * A delivery option computed at checkout (FUL-02, docs/modules/fulfillment/delivery-zones.md): one per
 * available method, the chosen one selected. The cost is frozen here, so
 * changing zones never changes a placed order.
 */
export const shippingRates = pgTable(
  'shipping_rates',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => shipments.id),
    method: shipmentMethod('method').notNull(),
    cost: money('cost'),
    isSelected: boolean('is_selected').notNull().default(false),
    /** Radius of the matched zone (courier); a copy, not a reference. */
    zoneRadiusM: integer('zone_radius_m'),
    /** Straight-line meters from the store to the address (courier). */
    distanceM: integer('distance_m'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('shipping_rates_shipment_method_unique').on(
      t.shipmentId,
      t.method,
    ),
    uniqueIndex('shipping_rates_one_selected')
      .on(t.shipmentId)
      .where(sql`${t.isSelected}`),
    check('shipping_rates_cost', sql`${t.cost} >= 0`),
    check(
      'shipping_rates_zone',
      sql`(${t.zoneRadiusM} is null) = (${t.distanceM} is null) and (${t.method} = 'courier' or ${t.zoneRadiusM} is null) and coalesce(${t.distanceM}, 0) <= coalesce(${t.zoneRadiusM}, 0)`,
    ),
  ],
);

/**
 * A store's weekly delivery windows (FUL-03): per ISO weekday, wall-clock
 * times in the network time zone, each with a capacity. Replaced as a whole
 * set per store; concrete dates are `delivery_slots`.
 */
export const deliverySchedule = pgTable(
  'delivery_schedule',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    /** ISO weekday, 1 = Monday. */
    weekday: smallint('weekday').notNull(),
    startsAt: time('starts_at').notNull(),
    endsAt: time('ends_at').notNull(),
    /** Courier orders one date's window takes. */
    capacity: integer('capacity').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('delivery_schedule_location_weekday_start_unique').on(
      t.locationId,
      t.weekday,
      t.startsAt,
    ),
    check('delivery_schedule_weekday', sql`${t.weekday} between 1 and 7`),
    check('delivery_schedule_window', sql`${t.startsAt} < ${t.endsAt}`),
    check('delivery_schedule_capacity', sql`${t.capacity} between 1 and 1000`),
  ],
);

/**
 * A concrete delivery window of a store on a date (FUL-03). A row exists only
 * once the window is first booked or its capacity overridden; listing
 * computes the rest from the schedule. Never deleted by the API (the seed
 * removes the upcoming row it emptied when it backdates a booking).
 */
export const deliverySlots = pgTable(
  'delivery_slots',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    /** Override: null takes the schedule's capacity, 0 closes the slot. */
    capacity: integer('capacity'),
    /** Non-cancelled courier shipments holding this slot. */
    booked: integer('booked').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('delivery_slots_location_starts_unique').on(
      t.locationId,
      t.startsAt,
    ),
    check('delivery_slots_window', sql`${t.startsAt} < ${t.endsAt}`),
    check(
      'delivery_slots_capacity',
      sql`${t.capacity} is null or ${t.capacity} between 0 and 1000`,
    ),
    check('delivery_slots_booked', sql`${t.booked} >= 0`),
  ],
);

export type ShipmentRow = typeof shipments.$inferSelect;
export type DeliveryScheduleRow = typeof deliverySchedule.$inferSelect;
export type DeliverySlotRow = typeof deliverySlots.$inferSelect;
export type DeliveryZoneRow = typeof deliveryZones.$inferSelect;
export type ShippingRateRow = typeof shippingRates.$inferSelect;
export type ShipmentMethod = (typeof shipmentMethod.enumValues)[number];
export type ShipmentState = (typeof shipmentState.enumValues)[number];
