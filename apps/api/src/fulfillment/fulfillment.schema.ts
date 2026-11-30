import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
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
 * State of a shipment (init.md §4.7). `ready` is a pickup waiting at the
 * store, `shipped` a courier delivery on its way; `delivered` and `cancelled`
 * are terminal. Changed only through the shipment machine.
 */
export const shipmentState = pgEnum('shipment_state', [
  'pending',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
]);

/**
 * How an order leaves its store (FUL-01): picked up or delivered by courier.
 * One shipment per order (ADR-2), assembled by the order's store. Slots
 * (FUL-03) and the recipient (FUL-04) arrive with the features that write
 * them. Never deleted, like orders.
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
  ],
);

export type ShipmentRow = typeof shipments.$inferSelect;
export type ShipmentMethod = (typeof shipmentMethod.enumValues)[number];
export type ShipmentState = (typeof shipmentState.enumValues)[number];
