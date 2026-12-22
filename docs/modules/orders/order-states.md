---
title: Order states and transitions
module: orders
kind: reference
audience: [developer]
---

# Order states and transitions

How an order moves after it is placed: the fulfilment, payment and shipment states, the only writers of states and amounts (`OrderTransitions`, `OrderUpdater`), the state history and the payment and pickup expiry. The order itself, its endpoints and tables: [Orders](orders.md).

## States

Two independent state columns, each with its own machine in [`order-state-machine.ts`](../../../apps/api/src/orders/order-state-machine.ts): a table of **events**, each with the states it may start from and the state it leads to. The tables are data; `nextOrderState` / `nextPaymentState` answer "what does this event do to this state" (the next state, or `null` when not allowed).

### Fulfilment (`state`)

```mermaid
stateDiagram-v2
  [*] --> placed
  placed --> confirmed: confirm
  confirmed --> assembling: start_assembly
  assembling --> ready_for_pickup: mark_ready
  assembling --> in_delivery: dispatch
  ready_for_pickup --> completed: complete
  in_delivery --> completed: complete
  ready_for_pickup --> pickup_expired: expire_pickup
  placed --> cancelled: cancel
  confirmed --> cancelled: cancel
  assembling --> cancelled: cancel
  ready_for_pickup --> cancelled: cancel
  in_delivery --> returned: return
  completed --> returned: return
```

| Event            | From                                                    | To                 | Who                               |
| ---------------- | ------------------------------------------------------- | ------------------ | --------------------------------- |
| `confirm`        | `placed`                                                | `confirmed`        | staff, `orders:fulfil`            |
| `start_assembly` | `confirmed`                                             | `assembling`       | staff, `orders:fulfil`            |
| `mark_ready`     | `assembling`                                            | `ready_for_pickup` | staff, `orders:fulfil`            |
| `dispatch`       | `assembling`                                            | `in_delivery`      | staff, `orders:fulfil`            |
| `complete`       | `ready_for_pickup`, `in_delivery`                       | `completed`        | staff, `orders:fulfil`            |
| `cancel`         | `placed`, `confirmed`, `assembling`, `ready_for_pickup` | `cancelled`        | staff, `orders:cancel`            |
| `expire_pickup`  | `ready_for_pickup`                                      | `pickup_expired`   | system (PickupExpiry)             |
| `sell`           | `placed`                                                | `completed`        | system (POS sale)                 |
| `return`         | `in_delivery`, `completed`                              | `returned`         | system (`ReturnsService.receive`) |

- `cancelled`, `pickup_expired` and `returned` are terminal; `completed` only leads to `returned`.
- **`return` is system only** (ORD-04): `ReturnsService.receive` applies it when every piece of the order is back, i.e. the `restock` and `write_off` items of its received returns cover every line. It is not a staff event, moves no stock itself (the return's movements are posted by the receive) and moves the shipment to `returned`. A partial return leaves the state. See [Returns](returns.md#the-order).
- **`sell` is for the `pos` channel only** (POS-01): a counter sale goes `placed` to `completed` at once. It is not a staff event (not in `STAFF_ORDER_EVENTS`) and the notifier sends nothing for it. Guard: the order must be of channel `pos` and `paid`, else `409`. See [Counter sales](orders.md#counter-sales-pos).
- **`complete` needs a paid order** (POS-05): `OrderTransitions` refuses it while `payment_state` is neither `paid` nor `partially_refunded` (PAY-03) with `409` code `payment_required`, for every caller. An `in_store` pickup order is paid at the counter by the [handover](../pos/pickup-handover.md); courier orders are paid online before they are confirmed.
- An order with the courier is not cancelled: a failed delivery is a [return](returns.md): the courier brings the goods back, staff record a return with reason `delivery_failed`, and receiving it moves the order to `returned`.
- **`confirm` is guarded and normally automatic** (PAY-01). The guard: an `online` order that is not `paid` cannot be confirmed (`409`, also for staff). The automatic confirm: an `in_store` order at placement, an `online` order when it is paid (`OrderTransitions.recordPayment`). Staff `confirm` stays for an order that is still `placed` and allowed by the guard.
- **`mark_ready` and `dispatch` are both allowed from `assembling` by the order machine.** The shipment's method is the guard: `mark_ready` only for pickup, `dispatch` only for courier (`409` otherwise, see [`OrderTransitions`](#ordertransitions)).

### Payment (`payment_state`)

| Event              | From                         | To                   |
| ------------------ | ---------------------------- | -------------------- |
| `pay`              | `pending`, `failed`          | `paid`               |
| `fail`             | `pending`                    | `failed`             |
| `refund`           | `paid`, `partially_refunded` | `refunded`           |
| `refund_partially` | `paid`, `partially_refunded` | `partially_refunded` |

System only: payments ([PAY-01](../payments/payments.md), PAY-02), the POS handover (POS-05) and [refunds](../payments/refunds.md) (PAY-03) drive it. No endpoint changes it — a payment state without a payment record would be a lie. `refund` and `refund_partially` are chosen by `refundEvent` from the net paid (`payment_total - refund_total`): nothing left gives `refund`, less than `total` gives `refund_partially`, still covering `total` gives no event (a surplus went back, the order stays `paid`).

### Shipment (`shipment_state`)

`orders.shipment_state` (enum `order_shipment_state`: `pending`, `ready`, `shipped`, `delivered`, `cancelled`, `returned`) is the order-level summary of its shipments, like Spree's `order.shipment_state`. With one shipment it equals the shipment's state; split shipments would add values such as `partial`. Only `OrderTransitions` writes it.

The machine lives with the shipment, in [Fulfillment](../fulfillment/shipments.md#states). Order events drive it, not the other way round: `SHIPMENT_EVENT_OF` in `order-state-machine.ts` maps `mark_ready` to `ready`, `dispatch` to `ship`, `complete` to `deliver`, `cancel` and `expire_pickup` to `cancel`, `sell` to `hand_over`, `return` to `return`; `confirm` and `start_assembly` touch no shipment. See [how order events drive the shipment](../fulfillment/shipments.md#how-order-events-drive-the-shipment).

### `OrderTransitions`

[`order-transitions.service.ts`](../../../apps/api/src/orders/order-transitions.service.ts), exported from `OrdersModule`, is the only writer of `state`, `payment_state` and `shipment_state` after placement; the amounts belong to [`OrderUpdater`](#orderupdater) (rule §8.8). `changeState(tx, orderId, event, actor)` / `changePaymentState(…)` run in the **caller's** transaction, so a transition commits with its consequences (stock reservation, payment record):

1. `SELECT … FOR UPDATE` the order: concurrent transitions of one order serialize, the second sees the first one's result.
2. Ask the machine; not allowed → `409 Cannot apply <event> to an order that is <state>`. `complete` of an order that is neither `paid` nor `partially_refunded` → `409` code `payment_required` (POS-05; a part of the money may have gone back for a return while the order was still `in_delivery`).
3. `changeState` only: apply the mapped shipment event with `ShipmentsService.apply` (locks the shipment row). Refused → `409 Cannot apply dispatch to a pickup order` / `Cannot apply mark_ready to a courier order`, nothing is written.
4. `UPDATE` `state` and `shipment_state` together (or `payment_state`), return the row. `mark_ready` also sets `pickup_expires_at` = now + the store's `pickup_hold_hours` and `pickup_reminder_at` ([Pickup reminder](#pickup-reminder)).
5. Stock consequences, in the same transaction ([Reservations](../inventory/reservations.md)):
   - `cancel` and `expire_pickup` release the order's reservations and its promotion redemption (`Promotions.release`, [Promotions](../pricing/promotions.md#redemption-and-release));
   - `sell` consumes the reservations with movement type `sale_pos` (FIFO) and fills the line costs, like `complete` does with `sale_online`; `OrderTransitions` refuses it unless the order is of channel `pos` and `paid` (`409`);
   - the goods leaving the store post the sale: `complete` of a pickup order and `dispatch` of a courier order consume the reservations (`sale_online`, FIFO) and fill `order_items.cost` and `unit_cost` (the cost divided by `qty`, rounded half up). `complete` of a courier order posts nothing. Short physical stock → `409`, the transition is not applied.

`actor` is the staff user id, `null` for the system. Step 4 also writes the [history](#state-history) rows (ORD-05) in the same transaction; after it, step 6 calls [`OrderNotifier`](#customer-emails) in the same transaction. The same transaction adds the outbox message `orders.state-changed` (key: the order id; not for channel `pos`) with the order, the event, both states and the shipment method; the POS order feed reads it: [Order feed](../pos/order-feed.md#the-event-ordersstate-changed). When the transition posts the sale (counter `sell`, courier `dispatch`, pickup `complete`) it also adds `orders.sale-posted` (key: the order id, both channels, only if stock was consumed) for the [real-time sales rollup](../analytics/README.md#real-time-rollup).

Payments reach the order only through four more methods (PAY-01, PAY-03), all in the caller's transaction:

- `recordPayment(tx, orderId, actor)`: the payment must already be stored as `completed` in the caller's transaction. It calls [`OrderUpdater.update`](#orderupdater), which sets `payment_total` to the sum of completed payments. Once `payment_total >= total` it applies `pay` (an already `paid` order keeps its state), clears `payment_expires_at`, and confirms an `online` order that is still `placed`. Overpayment is logged. In a terminal state (`completed`, `returned`, `cancelled`, `pickup_expired`: `TERMINAL_STATES`) the money is still recorded and a warning says a refund is needed ([Refunds](../payments/refunds.md)).
- `recordRefund(tx, orderId, actor)` (PAY-03): the refund must already be stored as `completed`. `OrderUpdater.update` recomputes `refund_total`, then `refundEvent` decides whether `refund` or `refund_partially` applies; the change is written to `state_changes` with the event. `lockForRefund(tx, number)` locks the order by number for a refund; `findByNumber(db, number)` reads it without a lock.
- `recordPaymentFailure(tx, orderId)`: applies `fail` (`pending` → `failed`); an order already `failed` or paid is left as it is.
- `lockAwaitingPayment(tx, token, now)`: locks the guest's order for starting a payment and returns the outstanding amount (`total - payment_total`) and the deadline. `404` unknown token; `409` the order is paid in the store, its payment is not `pending` or `failed`, it is not `placed`, or the deadline has passed.

**Why lock, then decide in TypeScript**, not one `UPDATE … WHERE state IN (…)`: guards that read other fields (the shipment method, the payment method and state) stay unit-testable. **Why no library** (XState …): seven and four rows, no nesting or timers.

### Customer emails

[`OrderNotifier`](../../../apps/api/src/orders/order-notifier.service.ts) (NTF-02) is called by `changeState` right after the `state_changes` row, in the same transaction. It enqueues an email to `orders.contact_email` through [Notifications](../notifications/README.md#order-messages); an order without an email gets nothing. Events and templates are listed in the [trigger table](../notifications/README.md#order-messages). The mail's language and link use `orders.locale`; null means the network default locale (settings, then `DEFAULT_LOCALE`). A failed validation (`InvalidNotificationError`) is logged (order number and template, no address) and never blocks the transition; any other error propagates and rolls the transition back.

## `OrderUpdater`

[`order-updater.service.ts`](../../../apps/api/src/orders/order-updater.service.ts), exported from `OrdersModule`, is the only writer of the order's amounts after placement (ORD-06, [#86](https://github.com/DevAgassi/flower-network/issues/86), rule §8.8 in [CLAUDE.md](../../../CLAUDE.md)), as `OrderTransitions` is the only writer of the states. Placement still writes the initial totals from the checkout quote.

`update(tx, orderId)` runs in the caller's transaction, under the order's row lock (`404` for an unknown order):

1. Read the order's items and adjustments (both by `id`, which is the order the adjustments were applied in).
2. `recalculateOrder` ([`order-totals.ts`](../../../apps/api/src/orders/order-totals.ts), pure) feeds `calculatePrice` with the snapshot `unit_price` of each item (never the current catalog price) and each adjustment's `requested_amount`. A discount clamped earlier grows back when its base grows.
3. Write only what changed: item `amount`, `adjustment_total`, `total`; adjustment applied `amount`; the order's `item_total`, `adjustment_total`, `promo_total`, `shipment_total`, `total`, `payment_total` and `refund_total`. Nothing changed → no `UPDATE` of the order.
4. `payment_total` = sum of the order's completed payments (`payment_total < total` means the order is underpaid), and `refund_total` = sum of its completed refunds, both read through `OrderPaymentTotals` ([`order-payment-totals.ts`](../../../apps/api/src/orders/order-payment-totals.ts)). Orders may not query `payments` and `payments` imports `orders`, so `PaymentsService` and `RefundsService` register the readers at start-up (the pattern of `OnlinePaymentGate`); nothing registered throws.

It is idempotent and never touches the states. `OrderTransitions` depends on it (`recordPayment` calls it), not the other way round. Because the stored amounts can always be recomputed from the rows, `pnpm db:verify` checks `order_totals_match_rows` ([Seed data](../platform/seed-data.md)).

Not done: a staff endpoint that adds a discount or a charge to a placed order (no roadmap feature yet; it will call `OrderUpdater`), and the payment state when a total changes after payment (no feature yet).

## State history

Every change of `orders.state`, `orders.payment_state`, `payments.state`, `refunds.state`, `shipments.state` and `return_authorizations.state` writes one row to `state_changes` (ORD-05, [#85](https://github.com/DevAgassi/flower-network/issues/85)), in the transaction of the change. A refused transition writes nothing. The code is the small module [`state-changes/`](../../../apps/api/src/state-changes/): its docs live here because `state-changes` is not a roadmap module and the history is read through the order.

| Column                         | Meaning                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `id`                           | UUIDv7; the timeline sorts by it                                               |
| `order_id`                     | FK to `orders`, `on delete cascade`: the order the entity belongs to           |
| `entity_type`                  | enum `state_change_entity`: `order`, `payment`, `shipment`, `return`, `refund` |
| `entity_id`                    | id of the order, payment or shipment (no FK: polymorphic)                      |
| `field`                        | `state` or `payment_state` (the latter only for `order`)                       |
| `previous_state`, `next_state` | text; `previous_state` is `null` when the entity was created in `next_state`   |
| `event`                        | the machine event (`confirm`, `cancel`, `pay`, `ship` …); `null` at creation   |
| `user_id`                      | FK to `users`: the staff member; `null` = the system or a webhook              |
| `created_at`                   | `timestamptz`                                                                  |

Index `(order_id, id)`. `StateChanges.record(tx, change)` inserts one row in the caller's transaction; `forOrder(db, orderId)` reads the order's rows by `id`. `StateChangesModule` exports the service; it sits below `orders`, `payments` and `fulfillment`, so all three can write.

### Writers

| Writer                                                        | Rows                                                                                                                                                                      |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OrdersService` placement                                     | `order/state` `null → placed`, `order/payment_state` `null → pending`                                                                                                     |
| `OrderTransitions.changeState`                                | `order/state` with the event and actor (the in-store auto `confirm` and both expiry sweeps too, actor `null`)                                                             |
| `changePaymentState`, `recordPayment`, `recordPaymentFailure` | `order/payment_state` with the caller's actor (`pay` from a settled payment: `null`); `fail` always `null`                                                                |
| `ShipmentsService.create` / `apply`                           | `shipment/state` `null → pending`; then the shipment event (`ready`, `ship`, `deliver`, `cancel`) with the actor passed down from the order transition                    |
| `ReturnsService` create / `receive` / `cancel`                | `return/state` `null → authorized`; then `receive` or `cancel` with the actor. A receive that returns the order also writes `order/state` (`return`) and `shipment/state` |
| `PaymentsService` start / `settleIn`                          | `payment/state` `null → pending`; then the outcome (`completed` or `failed`) as the event, actor `null`                                                                   |

`ShipmentsService.apply` is written before the order row in one transition, so in one transaction the shipment row comes first. `orders.shipment_state` gets no rows: it summarises the shipment, whose rows are its history.

### Reading

`GET /orders/{number}/history` returns `{ items: [{ id, entityType, entityId, field, event, previousState, nextState, actor: { id, name } | null, createdAt }] }`, oldest first by `id`. It is not paginated: one order has a bounded handful of transitions. Actor names come from `UsersService.namesByIds`, so a florist without `staff:read` still sees who acted.

### Backfill and invariants

Migration `0030_state_changes.sql` writes one creation row per existing order (`state` and `payment_state`), payment and shipment. PostgreSQL 17 has no `uuidv7()`, so a temporary SQL function builds v7-shaped ids from the entity's creation time; they sort before every later row ([journal](journal.md)). The backfill rows have `created_at` = the migration time.

`pnpm db:verify` checks `state_changes_match_current` (every entity has history and its latest `next_state` equals the current column) and `state_changes_chain_continuous` (the first row of each `(entity_type, entity_id, field)` has `previous_state` null, each next row continues the previous one); see [Seed data](../platform/seed-data.md).

### Decisions (ORD-05)

| Decision                                      | Why                                                                                                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| One table for all entities, in a small module | [Database conventions](../platform/database.md#conventions); `fulfillment` cannot import `orders`, so the writer lives below both |
| `order_id` on every row                       | the timeline (order, payments, shipment) is one read; `orders` may not query `payments`                                           |
| `field` column                                | the order has two machines (`state`, `payment_state`)                                                                             |
| Creation rows (`previous_state` null)         | the timeline starts at placement; the chain invariant becomes checkable                                                           |
| Text states, enum entity type                 | states come from four different enums                                                                                             |
| No pagination                                 | bounded per order                                                                                                                 |
| Backfill instead of tolerant invariants       | no entity without history, the invariants stay strict                                                                             |

The admin shows the history on the [order page](guides/orders-screen.md) (ADM-08). Not done: a reason text, a customer actor (IAM-03).

## Pickup expiry

A ready pickup order waits for the customer for the store's `pickup_hold_hours` ([Stores](../locations/locations.md), default 24, 1–168). The clock starts at `mark_ready`: `orders.pickup_expires_at`.

[`PickupExpiry`](../../../apps/api/src/orders/pickup-expiry.service.ts) is a cron job (`@nestjs/schedule`, every minute, name `order-pickup-expiry`) that runs where `OUTBOX_RELAY` is not `off`, like the cart cleanup:

1. Read up to 100 orders in `ready_for_pickup` with `pickup_expires_at <= now`, oldest first (partial index `orders_pickup_expiry`); repeat while a full batch was expired.
2. Each order in its own transaction: `SELECT … FOR UPDATE SKIP LOCKED` (an order a staff member is changing is left for the next run), then `OrderTransitions.changeState(tx, id, 'expire_pickup', null)`: state `pickup_expired`, the shipment cancelled, the reservations released.
3. An order that fails is logged (`warn`) and skipped; the others go on.

**Why a cron sweep over a DB deadline** and not BullMQ delayed jobs: the deadline is a column, so a Redis loss, a missed minute or a changed `pickup_hold_hours` cannot lose or strand an expiry; it only delays it. No new dependency or queue yet (reasons in [#62](https://github.com/DevAgassi/flower-network/issues/62)).

## Pickup reminder

`mark_ready` also sets `orders.pickup_reminder_at` = `pickup_expires_at` - `min(3 hours, hold / 2)` ([`pickupReminderAt`](../../../apps/api/src/orders/pickup-reminder.ts)), so a short hold is still reminded in its middle. CHECK `orders_pickup_reminder_before_deadline`: null, or the deadline is set and the reminder is before it. Orders made ready before NTF-04 have no reminder.

[`PickupReminder`](../../../apps/api/src/orders/pickup-reminder.service.ts) is a cron job (`@nestjs/schedule`, every minute, name `order-pickup-reminder`) that runs where `OUTBOX_RELAY` is not `off`:

1. Read up to 100 orders in `ready_for_pickup` with `pickup_reminder_at <= now`, oldest first (partial index `orders_pickup_reminder`); repeat while a batch made progress.
2. Each order in its own transaction: `SELECT … FOR UPDATE SKIP LOCKED` with the state and the due time re-checked. If 15 minutes or more are left, `OrderNotifier.pickupReminder` queues `order.pickup_reminder` by email or to the phone (a phone message waits for the end of the quiet hours; [Notifications](../notifications/README.md#order-messages)). The column is always cleared, so an order is looked at once.
3. A reminder that is late (less than 15 minutes before the deadline) is dropped without a message. An order that fails is logged (`warn`) and skipped.

Not done: a setting for the lead time, showing the reminder in the admin or the API.

## Payment expiry

An online order holds its stock for 15 minutes while it waits for its payment: `orders.payment_expires_at` = `placed_at` + `ONLINE_PAYMENT_HOLD_MINUTES` (15, a constant in [`payment-expiry.service.ts`](../../../apps/api/src/orders/payment-expiry.service.ts), not a setting). Paying clears it.

[`PaymentExpiry`](../../../apps/api/src/orders/payment-expiry.service.ts) is a cron job (`@nestjs/schedule`, every minute, name `order-payment-expiry`) that runs where `OUTBOX_RELAY` is not `off`, the same pattern as [`PickupExpiry`](#pickup-expiry):

1. Read up to 100 orders in `placed` with `payment_expires_at <= now` and `payment_state` not `paid`, oldest first (partial index `orders_payment_expiry`); repeat while a full batch was expired.
2. Each order in its own transaction: `SELECT … FOR UPDATE SKIP LOCKED` (an order being paid or changed is left for the next run), then `OrderTransitions.changeState(tx, id, 'cancel', null)`: state `cancelled` by the system, the reservations released.
3. An order that fails is logged (`warn`) and skipped.

**Why a cron sweep over a DB deadline**: same reasons as for the pickup expiry; no BullMQ, a lost queue cannot strand an expiry. A paid order has no deadline and is never touched. The deadline is also handed to the provider as `expiresAt`.

## Decisions (ORD-03)

| Decision                                         | Why                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| Cron sweep over BullMQ delayed jobs              | see above                                                               |
| The sale is posted at handover, not at placement | the goods are in the store until then; a cancel or expiry only releases |
| The pickup clock starts at `mark_ready`          | the customer is told to come only when the bouquet is ready             |
