import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { productVariants } from '../catalog/catalog.schema.js';
import { customers } from '../customers/customers.schema.js';
import { phoneColumnDigits } from '../database/phone-search.js';
import { shipments } from '../fulfillment/fulfillment.schema.js';
import { users } from '../identity/identity.schema.js';
import { locations } from '../locations/locations.schema.js';
import { MANUAL_ADJUSTMENT_REASONS } from '../pricing/manual-adjustments.js';
import { RETURN_DECISIONS } from './return-plan.js';

/** Where the order was taken: the storefront or the shop's POS (POS-01). */
export const orderChannel = pgEnum('order_channel', ['online', 'pos']);

/**
 * Fulfilment state (docs/modules/orders/order-states.md). ORD-01 only writes `placed`; the
 * transitions belong to the state machine (ORD-02).
 */
export const orderState = pgEnum('order_state', [
  'placed',
  'confirmed',
  'assembling',
  'ready_for_pickup',
  'in_delivery',
  'completed',
  'cancelled',
  'pickup_expired',
  'returned',
]);

/** Payment state, independent of `state`; ORD-01 only writes `pending`. */
export const orderPaymentState = pgEnum('order_payment_state', [
  'pending',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
]);

/**
 * Shipment state of the order (docs/modules/orders/order-states.md): the order-level summary of
 * its shipments, like Spree's `order.shipment_state`. With one shipment per
 * order (ADR-2) it equals that shipment's `shipment_state`; split shipments
 * would add summary values here (`partial` …), not to the shipment's enum.
 */
export const orderShipmentState = pgEnum('order_shipment_state', [
  'pending',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
]);

/** Where an adjustment comes from; the same values as the pricing `AdjustmentSource`. */
export const adjustmentSource = pgEnum('adjustment_source', [
  'promotion',
  'shipping',
  'manual',
]);

/** Why a person changed the price (POS-06); the values live with the pure pricing code. */
export const manualAdjustmentReason = pgEnum(
  'manual_adjustment_reason',
  MANUAL_ADJUSTMENT_REASONS,
);

/**
 * How the customer pays (PAY-01): `online` before the shop starts work, or
 * `in_store` at the POS when collecting a pickup order. Not the instrument of
 * one payment: that is `payments.method` (`online_card`, `pos_cash` …).
 */
export const orderPaymentMethod = pgEnum('order_payment_method', [
  'online',
  'in_store',
]);

const money = (name: string) => bigint(name, { mode: 'bigint' }).notNull();

/**
 * An order (ORD-01): the fixed commitment a cart turned into. One fulfilling
 * store per order (ADR-2). `number` and `token` are the outside identities;
 * `id` is never shown. Totals are denormalized from `PriceCalculator`.
 */
export const orders = pgTable(
  'orders',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** `R` + 9 random digits; random so it does not reveal the order volume. */
    number: varchar('number', { length: 10 }).notNull(),
    /** The guest's link to the order status; stored as is (notifications need it). */
    token: varchar('token', { length: 43 }).notNull(),
    channel: orderChannel('channel').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    state: orderState('state').notNull().default('placed'),
    paymentState: orderPaymentState('payment_state')
      .notNull()
      .default('pending'),
    /** Mirrors the shipment's state; written only by `OrderTransitions`. */
    shipmentState: orderShipmentState('shipment_state')
      .notNull()
      .default('pending'),
    paymentMethod: orderPaymentMethod('payment_method').notNull(),
    /** Null only for a counter sale (channel `pos`): a walk-in customer is anonymous. */
    contactName: varchar('contact_name', { length: 200 }),
    contactPhone: varchar('contact_phone', { length: 32 }),
    /**
     * `contact_phone` in E.164 (IAM-05), read in the network's country when
     * the order was placed; null when it is no mobile number. Finds the guest
     * orders of a customer who verified the number.
     */
    contactMobile: varchar('contact_mobile', { length: 16 }),
    contactEmail: varchar('contact_email', { length: 254 }),
    /**
     * The signed-in customer who placed the order (IAM-03); null for a guest
     * order, and after the customer deleted the account.
     */
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    /**
     * Storefront locale (BCP 47) the order was placed in, for the customer
     * notifications; null = unknown (network default locale).
     */
    locale: varchar('locale', { length: 35 }),
    /** `Σ unit_price × qty` of the lines. */
    itemTotal: money('item_total'),
    /** `Σ` applied non-shipping adjustments (promotion + manual). */
    adjustmentTotal: money('adjustment_total'),
    /** `Σ` applied promotion adjustments, `≤ 0`. */
    promoTotal: money('promo_total'),
    /** `Σ` shipping adjustments: the delivery cost. */
    shipmentTotal: money('shipment_total'),
    total: money('total'),
    /** What has been paid; `payment_total < total` means underpaid. */
    paymentTotal: money('payment_total').default(sql`0`),
    /**
     * What has been paid back (PAY-03): the sum of completed refunds, written
     * only by `OrderUpdater`. `payment_total` stays gross; the net paid is
     * `payment_total - refund_total`.
     */
    refundTotal: money('refund_total').default(sql`0`),
    /**
     * The cart the order was placed from (IAM-07): one cart, at most one
     * order. The idempotency key of a checkout from an account's cart. No
     * foreign key: the cart is deleted with the placement. Null for POS sales
     * and for orders older than the column.
     */
    cartId: uuid('cart_id'),
    /**
     * SHA-256 of the cart token the order was placed from: the idempotency
     * key of a checkout from a guest cart. Null for POS sales and for the
     * cart of an account, which has no token.
     */
    cartTokenHash: varchar('cart_token_hash', { length: 64 }),
    /**
     * The idempotency key of a counter sale (POS-01, the `Idempotency-Key`
     * header); set exactly for the `pos` channel.
     */
    posSaleKey: uuid('pos_sale_key'),
    publicMetadata: jsonb('public_metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    privateMetadata: jsonb('private_metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
    /**
     * When a ready pickup order expires (ORD-03): set by `mark_ready`
     * from the store's pickup hold; the expiry sweep reads it.
     */
    pickupExpiresAt: timestamp('pickup_expires_at', { withTimezone: true }),
    /**
     * When the "pickup expires soon" reminder is due (NTF-04): set by
     * `mark_ready` next to the deadline, cleared by `PickupReminder` once the
     * reminder is sent or dropped. Meaningful only while `ready_for_pickup`.
     */
    pickupReminderAt: timestamp('pickup_reminder_at', { withTimezone: true }),
    /**
     * Until when an online order waits for its payment (PAY-01): set at
     * placement, cleared when paid; the payment expiry sweep cancels the
     * order after it. Always null for `in_store`.
     */
    paymentExpiresAt: timestamp('payment_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('orders_number_unique').on(t.number),
    uniqueIndex('orders_token_unique').on(t.token),
    uniqueIndex('orders_cart_id_unique')
      .on(t.cartId)
      .where(sql`${t.cartId} is not null`),
    uniqueIndex('orders_cart_token_hash_unique')
      .on(t.cartTokenHash)
      .where(sql`${t.cartTokenHash} is not null`),
    uniqueIndex('orders_pos_sale_key_unique')
      .on(t.posSaleKey)
      .where(sql`${t.posSaleKey} is not null`),
    index('orders_location_id_idx').on(t.locationId, t.id),
    index('orders_customer_id_idx').on(t.customerId, t.id),
    // `GET /orders/mine` also finds guest orders by the verified email or phone.
    index('orders_contact_email_lower_idx').on(sql`lower(${t.contactEmail})`),
    index('orders_contact_mobile_idx').on(t.contactMobile),
    // The staff search (`orderSearchCondition`, ORD-07) joins these four with
    // OR: without any one of them PostgreSQL reads the whole table again.
    // `fastupdate` off: the entries are written at once, not in a batch that
    // would stop one checkout for about 0.2 s.
    index('orders_number_trgm_idx')
      .using('gin', sql`${t.number} gin_trgm_ops`)
      .with({ fastupdate: false }),
    index('orders_contact_name_trgm_idx')
      .using('gin', sql`${t.contactName} gin_trgm_ops`)
      .with({ fastupdate: false }),
    index('orders_contact_email_trgm_idx')
      .using('gin', sql`${t.contactEmail} gin_trgm_ops`)
      .with({ fastupdate: false }),
    index('orders_contact_phone_trgm_idx')
      .using('gin', sql`${phoneColumnDigits(t.contactPhone)} gin_trgm_ops`)
      .with({ fastupdate: false }),
    index('orders_pickup_expiry')
      .on(t.pickupExpiresAt)
      .where(sql`${t.state} = 'ready_for_pickup'`),
    index('orders_pickup_reminder')
      .on(t.pickupReminderAt)
      .where(
        sql`${t.state} = 'ready_for_pickup' and ${t.pickupReminderAt} is not null`,
      ),
    check(
      'orders_pickup_reminder_before_deadline',
      sql`${t.pickupReminderAt} is null or (${t.pickupExpiresAt} is not null and ${t.pickupReminderAt} < ${t.pickupExpiresAt})`,
    ),
    index('orders_payment_expiry')
      .on(t.paymentExpiresAt)
      .where(sql`${t.state} = 'placed' and ${t.paymentExpiresAt} is not null`),
    check(
      'orders_payment_deadline',
      sql`${t.paymentMethod} = 'online' or ${t.paymentExpiresAt} is null`,
    ),
    check(
      'orders_pos_sale_key',
      sql`(${t.channel} = 'pos') = (${t.posSaleKey} is not null)`,
    ),
    check(
      'orders_contact',
      sql`${t.channel} = 'pos' or (${t.contactName} is not null and ${t.contactPhone} is not null)`,
    ),
    check('orders_number_format', sql`${t.number} ~ '^R[0-9]{9}$'`),
    check('orders_item_total', sql`${t.itemTotal} >= 0`),
    check('orders_promo_total', sql`${t.promoTotal} <= 0`),
    check('orders_shipment_total', sql`${t.shipmentTotal} >= 0`),
    check('orders_payment_total', sql`${t.paymentTotal} >= 0`),
    check(
      'orders_refund_total',
      sql`${t.refundTotal} >= 0 and ${t.refundTotal} <= ${t.paymentTotal}`,
    ),
    check(
      'orders_total',
      sql`${t.total} >= 0 and ${t.total} = ${t.itemTotal} + ${t.shipmentTotal} + ${t.adjustmentTotal}`,
    ),
  ],
);

/**
 * What an order line is (POS-04): a catalog variant, or a bouquet the florist
 * built at the counter (a name and a list of components, no variant).
 */
export const orderItemKind = pgEnum('order_item_kind', [
  'variant',
  'custom_bouquet',
]);

/**
 * One line of an order: a snapshot of the name, SKU and price at placement,
 * so catalog changes never rewrite history. The cost is FIFO over stock
 * batches and is known only when the sale consumes them, so it is set then.
 */
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    kind: orderItemKind('kind').notNull().default('variant'),
    /** Null exactly for a `custom_bouquet` line. */
    variantId: uuid('variant_id').references(() => productVariants.id),
    /** The bouquet name the florist gave, for a `custom_bouquet` line. */
    productName: varchar('product_name', { length: 200 }).notNull(),
    /** Null exactly for a `custom_bouquet` line. */
    sku: varchar('sku', { length: 64 }),
    qty: integer('qty').notNull(),
    /** Selling price of one piece at placement. */
    unitPrice: money('unit_price'),
    /** `unit_price × qty`. */
    amount: money('amount'),
    /** Applied adjustments on this line, `≤ 0` today (discounts). */
    adjustmentTotal: money('adjustment_total'),
    /** `amount + adjustment_total`. */
    total: money('total'),
    /** Cost of one piece; set with `cost` when the sale is posted. */
    unitCost: bigint('unit_cost', { mode: 'bigint' }),
    /** Exact cost of the consumed batch shares; set when the sale is posted. */
    cost: bigint('cost', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('order_items_order_id_idx').on(t.orderId),
    index('order_items_variant_id_idx').on(t.variantId),
    check(
      'order_items_kind_variant',
      sql`(${t.kind} = 'variant') = (${t.variantId} is not null)`,
    ),
    check(
      'order_items_kind_sku',
      sql`(${t.kind} = 'variant') = (${t.sku} is not null)`,
    ),
    check('order_items_qty', sql`${t.qty} > 0`),
    check('order_items_unit_price', sql`${t.unitPrice} > 0`),
    check('order_items_amount', sql`${t.amount} = ${t.unitPrice} * ${t.qty}`),
    check(
      'order_items_total',
      sql`${t.total} >= 0 and ${t.total} = ${t.amount} + ${t.adjustmentTotal}`,
    ),
    check(
      'order_items_cost',
      sql`(${t.unitCost} is null) = (${t.cost} is null) and coalesce(${t.cost}, 0) >= 0 and coalesce(${t.unitCost}, 0) >= 0`,
    ),
  ],
);

/**
 * One component of a `custom_bouquet` line (POS-04): a snapshot of the
 * variant's name, SKU and current price at the sale, `qty` pieces per
 * bouquet. Only bouquet lines have rows.
 */
export const orderItemComponents = pgTable(
  'order_item_components',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    productName: varchar('product_name', { length: 200 }).notNull(),
    sku: varchar('sku', { length: 64 }).notNull(),
    /** Pieces per one bouquet. */
    qty: integer('qty').notNull(),
    /** Selling price of one piece at the sale. */
    unitPrice: money('unit_price'),
  },
  (t) => [
    uniqueIndex('order_item_components_item_variant_unique').on(
      t.orderItemId,
      t.variantId,
    ),
    index('order_item_components_variant_id_idx').on(t.variantId),
    check('order_item_components_qty', sql`${t.qty} between 1 and 1000`),
    check('order_item_components_unit_price', sql`${t.unitPrice} > 0`),
  ],
);

/**
 * A discount or charge on an order (Spree-style adjustments): bound to the
 * order and, for a line-level one, to the line; a shipment-level one (the
 * delivery cost, FUL-02) to the shipment. `amount` is the applied amount
 * after clamping.
 */
export const orderAdjustments = pgTable(
  'order_adjustments',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    /** Null for an order-level adjustment. */
    orderItemId: uuid('order_item_id').references(() => orderItems.id),
    /** Set for a shipment-level adjustment; always set for `shipping`. */
    shipmentId: uuid('shipment_id').references(() => shipments.id),
    sourceType: adjustmentSource('source_type').notNull(),
    /** Id of the promotion, shipping rate… that produced it, if any. */
    sourceId: uuid('source_id'),
    label: varchar('label', { length: 200 }).notNull(),
    /** The part of `requested_amount` that was applied (clamped for a discount). */
    amount: money('amount'),
    /** What the source asked for; `OrderUpdater` recomputes `amount` from it. */
    requestedAmount: money('requested_amount'),
    /** Set for a `manual` adjustment of a counter sale (POS-06). */
    reason: manualAdjustmentReason('reason'),
    /** The cashier's words; required for the reason `other`. */
    note: varchar('note', { length: 200 }),
    /** The manager who allowed a discount above the limit; null within it. */
    approvedBy: uuid('approved_by').references(() => users.id),
    /**
     * The share of a ticket the cashier could take off alone when this
     * discount was given (the setting at that moment); null for a fee.
     */
    limitPercent: integer('limit_percent'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('order_adjustments_order_id_idx').on(t.orderId),
    check(
      'order_adjustments_target',
      sql`(${t.sourceType} <> 'shipping' or ${t.shipmentId} is not null) and (${t.shipmentId} is null or ${t.orderItemId} is null)`,
    ),
    check(
      'order_adjustments_promotion_discount',
      sql`${t.sourceType} <> 'promotion' or ${t.amount} <= 0`,
    ),
    // A charge is never clamped; a discount is clamped toward zero.
    check(
      'order_adjustments_requested_amount',
      sql`(${t.requestedAmount} >= 0 and ${t.amount} = ${t.requestedAmount}) or (${t.requestedAmount} < 0 and ${t.amount} between ${t.requestedAmount} and 0)`,
    ),
    // The calculator's sign rules, so `OrderUpdater` can always recompute.
    check(
      'order_adjustments_requested_sign',
      sql`(${t.sourceType} <> 'promotion' or ${t.requestedAmount} < 0) and (${t.sourceType} <> 'shipping' or ${t.requestedAmount} >= 0) and (${t.sourceType} <> 'manual' or ${t.requestedAmount} <> 0)`,
    ),
    check(
      'order_adjustments_manual_reason',
      sql`(${t.reason} is null or ${t.sourceType} = 'manual')
        and (${t.note} is null or ${t.reason} is not null)
        and (${t.reason} is distinct from 'other' or ${t.note} is not null)
        and (${t.approvedBy} is null or ${t.limitPercent} is not null)
        and (${t.limitPercent} is not null) = (${t.reason} is not null and ${t.reason} <> 'florist_fee')
        and (${t.limitPercent} is null or ${t.limitPercent} between 0 and 100)`,
    ),
    // A fee is a charge on a line; every other reason is a discount.
    check(
      'order_adjustments_reason_sign',
      sql`${t.reason} is null or case when ${t.reason} = 'florist_fee' then ${t.requestedAmount} > 0 and ${t.orderItemId} is not null else ${t.requestedAmount} < 0 end`,
    ),
  ],
);

/** Lifecycle of a return authorization (ORD-04): `received` and `cancelled` are final. */
export const returnAuthorizationState = pgEnum('return_authorization_state', [
  'authorized',
  'received',
  'cancelled',
]);

/** Why the goods came back; `other` needs the return's note. */
export const returnReason = pgEnum('return_reason', [
  'quality',
  'damaged',
  'wrong_item',
  'delivery_failed',
  'changed_mind',
  'other',
]);

/** What happens to returned pieces; the values live with the pure planner. */
export const returnDecision = pgEnum('return_decision', RETURN_DECISIONS);

/**
 * A return authorization (ORD-04, `RA-<n>`): what comes back from one order
 * and why. Created `authorized`; receiving it posts the stock movements
 * (`source = return/<id>`) and fixes the costs. `location_id` is copied from
 * the order, whose location never changes (ADR-2). Written only by
 * `ReturnsService`.
 */
export const returnAuthorizations = pgTable(
  'return_authorizations',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `RA-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    state: returnAuthorizationState('state').notNull().default('authorized'),
    reason: returnReason('reason').notNull(),
    /** Required when the reason is `other`. */
    note: text('note'),
    /** Cost of the returned pieces, minor units; set when received. */
    totalCost: bigint('total_cost', { mode: 'bigint' }),
    /**
     * What the customer paid for the goods of this return, minor units
     * (PAY-06): set on receive as the growth of the order's returned value
     * (`returnedValue` after minus before), so the values of an order's
     * received returns add up to its returned value exactly. `0` until
     * received.
     */
    refundValue: bigint('refund_value', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * Σ `pending` + `completed` refunds with this return, minor units
     * (PAY-06). Written only by `RefundsService` through
     * `ReturnsService.addRefunded` (`refunded + delta`, under the order lock
     * or the refund's row lock).
     */
    refunded: bigint('refunded', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** Closed without a refund (PAY-06): the queue of refunds skips it. */
    refundWaivedAt: timestamp('refund_waived_at', { withTimezone: true }),
    refundWaivedBy: uuid('refund_waived_by').references(() => users.id),
    /** Why no refund is due, up to 500 characters. */
    refundWaiveNote: text('refund_waive_note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    receivedBy: uuid('received_by').references(() => users.id),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('return_authorizations_number_unique').on(t.number),
    index('return_authorizations_order_id_idx').on(t.orderId, t.id),
    index('return_authorizations_location_id_idx').on(t.locationId, t.id),
    index('return_authorizations_state_id_idx').on(t.state, t.id),
    check('return_authorizations_total_cost', sql`${t.totalCost} >= 0`),
    check(
      'return_authorizations_received_fields',
      sql`(${t.state} = 'received') = (${t.totalCost} is not null) and (${t.state} = 'received') = (${t.receivedAt} is not null) and (${t.state} = 'received') = (${t.receivedBy} is not null)`,
    ),
    check(
      'return_authorizations_cancelled_at',
      sql`(${t.state} = 'cancelled') = (${t.cancelledAt} is not null)`,
    ),
    check(
      'return_authorizations_refund_value',
      sql`${t.refundValue} >= 0 and (${t.state} = 'received' or ${t.refundValue} = 0)`,
    ),
    check('return_authorizations_refunded', sql`${t.refunded} >= 0`),
    check(
      'return_authorizations_refund_waived',
      sql`(${t.refundWaivedAt} is null) = (${t.refundWaivedBy} is null) and (${t.refundWaivedAt} is null) = (${t.refundWaiveNote} is null) and (${t.refundWaivedAt} is null or ${t.state} = 'received')`,
    ),
    // The queue of received returns awaiting a refund (PAY-06).
    index('return_authorizations_refund_due_idx')
      .on(t.locationId, t.id)
      .where(
        sql`${t.state} = 'received' and ${t.refundWaivedAt} is null and ${t.refundValue} > ${t.refunded}`,
      ),
  ],
);

/**
 * One line of a return: an order line, a quantity and a decision. `cost` is
 * set when the return is received (null for `not_returned`).
 */
export const returnItems = pgTable(
  'return_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    returnAuthorizationId: uuid('return_authorization_id')
      .notNull()
      .references(() => returnAuthorizations.id, { onDelete: 'cascade' }),
    /** Order of the line on the document. */
    position: integer('position').notNull(),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id),
    qty: integer('qty').notNull(),
    decision: returnDecision('decision').notNull(),
    cost: bigint('cost', { mode: 'bigint' }),
  },
  (t) => [
    uniqueIndex('return_items_line_decision_unique').on(
      t.returnAuthorizationId,
      t.orderItemId,
      t.decision,
    ),
    index('return_items_order_item_id_idx').on(t.orderItemId),
    check('return_items_qty', sql`${t.qty} > 0`),
    check('return_items_cost', sql`${t.cost} >= 0`),
  ],
);

export type ReturnAuthorizationRow = typeof returnAuthorizations.$inferSelect;
export type ReturnItemRow = typeof returnItems.$inferSelect;
export type ReturnAuthorizationState =
  (typeof returnAuthorizationState.enumValues)[number];
export type ReturnReason = (typeof returnReason.enumValues)[number];

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
export type OrderItemComponentRow = typeof orderItemComponents.$inferSelect;
export type OrderAdjustmentRow = typeof orderAdjustments.$inferSelect;
export type OrderPaymentMethod = (typeof orderPaymentMethod.enumValues)[number];
export type OrderState = (typeof orderState.enumValues)[number];
export type OrderPaymentState = (typeof orderPaymentState.enumValues)[number];
export type OrderShipmentState = (typeof orderShipmentState.enumValues)[number];
export type OrderChannel = (typeof orderChannel.enumValues)[number];
