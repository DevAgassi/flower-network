import {
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { users } from '../identity/identity.schema.js';
import { orders } from '../orders/orders.schema.js';

/** The entities whose state machines are recorded; `return` joins with ORD-04. */
export const stateChangeEntity = pgEnum('state_change_entity', [
  'order',
  'payment',
  'shipment',
]);

/** Which machine of the entity moved; `payment_state` exists only for orders. */
export type StateChangeField = 'state' | 'payment_state';

/**
 * One transition of one state machine of one entity (docs/modules/platform/database.md, Conventions). Written
 * in the transaction of the change, by `StateChanges.record` only.
 */
export const stateChanges = pgTable(
  'state_changes',
  {
    /** UUIDv7: the timeline of an order sorts by it. */
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** The order the entity belongs to: one indexed read gives the timeline. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    entityType: stateChangeEntity('entity_type').notNull(),
    /** Id of the order, payment or shipment; no FK, it is polymorphic. */
    entityId: uuid('entity_id').notNull(),
    field: text('field').$type<StateChangeField>().notNull(),
    /** `null`: the entity was created in `nextState`. */
    previousState: text('previous_state'),
    nextState: text('next_state').notNull(),
    /** The machine event; `null` at creation. */
    event: text('event'),
    /** Staff member who caused it; null for the system or the customer. */
    userId: uuid('user_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('state_changes_order_id_idx').on(t.orderId, t.id)],
);

export type StateChangeRow = typeof stateChanges.$inferSelect;
