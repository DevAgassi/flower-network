---
title: Refunds
module: payments
kind: reference
audience: [developer]
---

# Refunds

Money sent back for a completed payment (PAY-03, [#75](https://github.com/DevAgassi/flower-network/issues/75)). Overview: [Payments module](README.md). Staff steps: [Refund a customer](guides/refunds.md).

A refund belongs to **one** payment and goes back the way the money came: an online payment through the provider that took it (ADR-4), a counter payment (`pos_cash`, `pos_card`) at the counter inside the store's open cash shift. Online money never goes back in cash.

## Data

Code: [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts), migration `0040_refunds`.

Table `refunds`:

- `id`: UUIDv7.
- `number`: identity integer, shown as `RF-<n>` (`formatRefundNumber`).
- `order_id`: FK `orders`.
- `location_id`: FK `locations`; the order's store, copied (it never changes), so lists and scopes need no join.
- `payment_id`: FK `payments`.
- `return_authorization_id?`: FK `return_authorizations`; set exactly for reason `return`.
- `amount`: `bigint` minor units of the network currency.
- `reason`: enum `refund_reason`: `return`, `order_cancelled`, `overpayment`, `compensation`.
- `note?`: up to 500 characters.
- `state`: enum `refund_state`: `pending` (default), `completed`, `failed`.
- `cash_rounding`: signed `bigint`, default 0; the rounding of a cash refund at the counter (POS-07): the drawer paid out `amount + cash_rounding`. `amount` stays exact. No CHECK; the `cash_rounding_matches_shift_step` invariant guards it.
- `provider`: `payments.provider` of the payment, copied (`pos` for a counter payment).
- `provider_ref?`: the provider's id of the refund.
- `failure_reason?`: the provider's text, or the resolver's note.
- `resolution_note?`, `resolved_by?`: set when a person resolved a `pending` refund.
- `idempotency_key`: the `Idempotency-Key` of the creating request.
- `created_by`, `settled_at?`, `created_at`, `updated_at`.

Constraints and indexes:

- `refunds_amount`: `amount > 0`.
- `refunds_settled`: `(state = 'pending') = (settled_at is null)`.
- `refunds_return_link`: `(reason = 'return') = (return_authorization_id is not null)`.
- `refunds_failure_reason`: `(state = 'failed') = (failure_reason is not null)`.
- `refunds_compensation_note`: reason `compensation` needs a `note`.
- Unique: `refunds_number_unique`, `refunds_idempotency_key_unique`.
- Indexes on `(order_id, id)`, `(location_id, id)`, `payment_id`, `(state, id)`, `return_authorization_id`.

Other tables:

- `orders.refund_total`: sum of the order's **completed** refunds, default 0. CHECK `orders_refund_total`: `0 <= refund_total <= payment_total`. `payment_total` stays the gross sum of completed payments, so `total - payment_total` keeps meaning "still owed".
- `cash_operations.refund_id` and kind `refund` ([Cash shifts](../pos/cash-shifts.md)).
- `state_changes`: entity `refund` ([State history](../orders/order-states.md#state-history)).

`pending` and `completed` refunds count against every limit; `failed` ones do not. The only writer of `refunds.state` is `RefundsService` ([`refunds.service.ts`](../../../apps/api/src/payments/refunds.service.ts)).

## Reasons and limits

Code: [`refund-limits.ts`](../../../apps/api/src/payments/refund-limits.ts) (pure `refundLimit`, `checkRefund`). A refund needs the order's `payment_state` to be `paid` or `partially_refunded` (else `order_not_refundable`) and the payment to be `completed` (else `payment_not_refundable`). Every limit is also capped by what is left of the payment (`amount` minus its pending and completed refunds), and is checked under the order's row lock.

- `return`: needs a **received** return of the order (`return_not_received` otherwise). Bound **per return** (PAY-06): the value of the chosen return minus what its earlier refunds took (`refund_value - refunded`, see [Returned value](#returned-value)). `RefundContext.returnLeft` carries it.
- `order_cancelled`: order `cancelled` or `pickup_expired`. Bound: everything left of the payment.
- `overpayment`: any order state. Bound: `payment_total - total` minus earlier `overpayment` refunds. The order stays `paid`.
- `compensation`: order `completed` or `returned`; a note is required. Bound: everything left of the payment.

An amount above the bound is `409 refund_limit_exceeded` with `refundable`.

### Returned value

Code: [`returned-value.ts`](../../../apps/api/src/orders/returned-value.ts) (pure `returnedValue`), read through `ReturnsService.returnedValue`. It is what the customer paid for the returned pieces: each line's `total` per piece, plus a share of the **order-level adjustments** (bound to neither a line nor a shipment) in proportion to the line totals. It is computed over all received returns of the order at once (pieces of every decision count, `not_returned` too) and rounded down once, so several returns never drift: when everything is back, the value is the goods total exactly. Shipping is not goods; a failed delivery's fee goes back as `compensation`.

**Per return (PAY-06).** On receive, `ReturnsService` stores in `return_authorizations.refund_value` the growth of the order's returned value caused by this return. The values of an order's received returns therefore add up exactly to its returned value (invariant `return_values_add_up`), and the order's total is never split by rounding. `refund_value` is 0 until the return is received. `return_authorizations.refunded` is the sum of the pending and completed refunds with this return; only `RefundsService` changes it, through `ReturnsService.addRefunded` (`+amount` on create, `-amount` when a pending refund fails), as an increment under the return's row lock. Migration `0046_return_refund_queue` adds the columns; `0047_return_refund_backfill` (custom SQL, a plpgsql mirror of `returnedValue`, returns taken in received order) fills them for old returns: `refund_value` per return, and `refunded` by spreading the order's pending and completed `return` refunds over its returns in received order, each up to its value (under the old per-order limit a refund linked to one return could cover another's value). Details: [Returns](../orders/returns.md#data).

## Flows

### Online payment

`RefundsService.create`, two transactions with the provider call outside:

1. Read the order and payment without a lock; `assertLocationAccess`; a payment of another order is `400`. Look up the idempotency key (below).
2. Transaction 1: lock the order (`OrderTransitions.lockForRefund`), look up the key again, re-read the payment, validate (return, note, limits). The provider must have `refund` (else `409 refund_unavailable`). Insert the refund `pending` and its `state_changes` row (`null` to `pending`). Commit.
3. Call `PaymentProvider.refund`, outside any transaction.
4. Transaction 2: `settle` locks the refund row and sets `completed` or `failed` (a refund that is no longer `pending` is returned unchanged). `completed` calls `OrderTransitions.recordRefund` (below).

A `failed` answer is `201` with state `failed`. If the provider **throws**, or its answer cannot be stored, the refund stays `pending` and the call answers `502 refund_outcome_unknown` with `refundId`.

### LiqPay refund

[`LiqPayProvider.refund`](../../../apps/api/src/payments/liqpay-payment.provider.ts) calls `action: refund` on the same API as `status`, addressed by our payment id (`order_id`), with a 10 s timeout. The request has no idempotency key, and the status API does not report refunded amounts.

- `failed`: `result` is `error`, or `status` is `error` or `failure`.
- `completed`: `result` is `ok` and `status` is `reversed`, `success` or missing.
- Anything else (an in-progress status), an HTTP error, a timeout or an unreadable answer **throws**: the money may or may not have gone, the refund stays `pending`.

### monobank refund

[`MonobankProvider.refund`](../../../apps/api/src/payments/monobank-payment.provider.ts) calls `POST /api/merchant/invoice/cancel` with the invoice id, the `amount` (a part of the payment is fine) and `extRef` = our refund id.

- `completed`: status `success`.
- `failed`: status `failure`, or an HTTP error monobank documents as a refusal (400, 403, 404, 405, 429) with its `errCode` in the body.
- Anything else **throws** and the refund stays `pending`: `processing`, a timeout, a server error, an answer that is not monobank's JSON.

The request is never repeated: the documentation does not say that a second one with the same `extRef` is safe.

### WayForPay refund

[`WayForPayProvider.refund`](../../../apps/api/src/payments/wayforpay-payment.provider.ts) sends `REFUND` with our payment id, the `amount` (a part of the payment is fine) and our refund id in the comment.

- `completed`: status `Refunded` or `Voided` with reason 1100.
- `failed`: `Declined` with a clear reason (for example 1123, refund not allowed), or 1109, a request WayForPay could not read.
- Anything else **throws** and the refund stays `pending`: `RefundInProcessing`, `Declined` with an unclear reason (1129, 1131, 1134, 1138), a timeout, a server error, an unreadable answer.

WayForPay pays refunds from the merchant's balance with it. When the balance is too low, it takes the refund on (`RefundInProcessing`) and pays it when money arrives. The request has no idempotency key, so it is never repeated.

[`FakePaymentProvider.refund`](../../../apps/api/src/payments/fake-payment.provider.ts) completes at once. Provider webhooks are not used for refunds; `reversed` of LiqPay and monobank and `Refunded` of WayForPay stay `ignored` ([Payments](payments.md#liqpay)).

### Refund reconciliation

[`RefundReconciliation`](../../../apps/api/src/payments/refund-reconciliation.service.ts) is a cron every 5 minutes (skipped with `OUTBOX_RELAY=off`). It takes `pending` refunds older than 2 minutes whose provider can tell about them, in pages of 50, up to 10 pages per run. An error is logged and the run continues.

**One by one** (`fetchRefundStatus`, monobank): the status of an invoice lists its cancellations (`cancelList`) with our `extRef`.

- `success` with the refund's amount: settled `completed`, with the bank's reference (`rrn` or the approval code) as `provider_ref`;
- `failure`: settled `failed`;
- `processing`, or not in the list: stays `pending`, because the request may still be on its way. A person may resolve it;
- another amount is an error and settles nothing.

**By the sum** (`fetchRefundedTotal`, WayForPay): its status reports only how much went back for the payment in all (`refundAmount`). The pending refunds of a payment are settled `completed` together, and only when this sum is exactly our completed refunds plus all pending ones. With any other sum it cannot be told which refund went, so they stay `pending` for a person; after one of them is resolved the sum may be clear again. While a refund is in processing nothing is settled. A refund made by hand in the merchant cabinet makes the sums differ, too.

### Counter payment

One transaction, no provider call:

1. Lock the store's open cash shift `FOR UPDATE` through `CounterRefundDrawer` (`409 shift_not_open` when there is none).
2. Lock the order, look up the key, validate.
3. A `pos_cash` refund is paid out rounded to the open shift's cash rounding step (`roundCash`, [Cash rounding](../pos/cash-shifts.md#cash-rounding-pos-07)); a payout of 0 is `409 cash_rounds_to_zero`, a payout above the shift's expected cash is `409 insufficient_cash` with `expectedCash`. The refund keeps the exact `amount` and stores `cash_rounding = payout - amount` (a refund of 61.73 pays out 61.50 with step 50). Card refunds are never rounded.
4. Insert the refund `completed`, write `state_changes`, write the `refund` cash operation (method `cash` for `pos_cash`, `card` for `pos_card`), call `recordRefund`.

`pos` registers the implementation in [`CounterRefundDrawer`](../../../apps/api/src/payments/counter-refund-drawer.ts) (the `OrderPaymentTotals` pattern: `pos` imports `payments`, not the other way round). A card refund is made on the shop's bank terminal; the app only records it.

### Resolving a pending refund

`POST /refunds/{id}/resolve` is for a refund the provider did not answer and [reconciliation](#refund-reconciliation) cannot settle (every LiqPay refund, a monobank one that never reached the bank, and a WayForPay one that the sum does not explain). A person checks the provider's merchant cabinet and records `completed` or `failed` with a note (and optionally the provider's reference). It works once: `resolved_by` and `resolution_note` are stored, and a second call is `409 refund_not_pending`. A `failed` resolution frees the limit; a `completed` one moves the order like any completed refund.

The app never retries a pending refund and never fails it without the provider's word: a retry could pay twice, and a guessed `failed` would let staff pay twice.

## Locks

- Online create: order, then the new refund row (nobody else can wait on a row that does not exist yet).
- Counter create: shift, then order, then the new refund row. A sale, a close and a refund serialize on the shift.
- `settle` and `resolve`: refund row, then order (inside `recordRefund`).

No cycle: a transaction that holds an order lock never waits for an existing refund row, and `settle` takes the refund row first. This is also why the order is locked only after the shift: the same order as in a sale ([Cash shifts](../pos/cash-shifts.md#locking)).

## Idempotency

Header `Idempotency-Key` (a UUID, required). The key is looked up **twice**: once before any lock or check, so a repeat after the shift closed (or after the refund changed the order) still returns the stored refund and never calls the provider again; and again under the order lock, which catches parallel repeats. A pending refund is returned as it is. A key stored for another order or payment is `409 idempotency_key_reused`.

## The order side

- `OrderUpdater` writes `refund_total` (the reader of completed refunds is registered by `RefundsService` in `OrderPaymentTotals.registerRefunds`), see [OrderUpdater](../orders/order-states.md#orderupdater).
- `OrderTransitions.recordRefund(tx, orderId, actor)` runs after a completed refund: it recomputes the amounts and applies the event from `refundEvent` on the net `payment_total - refund_total`: `0` gives `refund` (`refunded`); below `total` gives `refund_partially`; still covering `total` gives nothing (a surplus went back, the order stays `paid`).
- `complete` accepts `partially_refunded` as well as `paid`: a partial return refund on an order still `in_delivery` must not block it.
- `returned` is a terminal state for the late-payment warning ([order states](../orders/order-states.md#ordertransitions)).
- `GET /orders?refundDue=true` lists orders that still owe money: `cancelled` or `pickup_expired` with `payment_total > refund_total`, and orders whose net paid is above `total`. A late payment on a cancelled, already refunded order shows up there again.

## API

Tag `refunds`. Code: [`refunds.controller.ts`](../../../apps/api/src/payments/refunds.controller.ts), [`refunds.contract.ts`](../../../apps/api/src/payments/refunds.contract.ts). Money fields are strings of minor units.

- `POST /orders/{number}/refunds`: permission `payments:refund` (owner, admin). Header `Idempotency-Key`. Body: `paymentId`, `amount`, `reason`, `returnId?`, `note?`. `201` the refund. `400` missing key, unknown payment or return, a return missing or given for the wrong reason, a missing note for `compensation`. `401`, `403` no permission or the store is not the user's. `404` unknown order. `409` codes: `refund_limit_exceeded` (`refundable`), `order_not_refundable`, `payment_not_refundable`, `return_not_received`, `refund_unavailable`, `shift_not_open`, `insufficient_cash` (`expectedCash`), `cash_rounds_to_zero`, `idempotency_key_reused`. The response `Refund` carries `cashRounding` (0 for card and online refunds); the admin tells the cashier how much to pay out. `502` `refund_outcome_unknown` (`refundId`).
- `GET /orders/{number}/refunds`: `orders:read`. The order's refunds, oldest first, and its payments with `refunded`, `refundable` and `limits` per reason (null when the reason is not allowed now). `limits.return` is the smaller of what is left of the payment and the sum of what is left of the order's received returns; a refund names one return and is bound by that one. `400`, `401`, `403`, `404`.
- `GET /refunds`: `orders:read`. Cursor page, newest first, limited to the user's stores. Query: `limit`, `cursor`, `state`, `locationId`, `orderNumber`, `returnId`. `403` for a store that is not the user's.
- `GET /refunds/{id}`: `orders:read`. `400`, `401`, `403`, `404`.
- `POST /refunds/{id}/resolve`: `payments:refund`. Body: `outcome` (`completed` or `failed`), `note`, `providerRef?`. `200` the refund. `409 refund_not_pending`.

A refund of an online payment that becomes `completed` (the provider's answer or a person's `resolve`) records an online `return` receipt in the same transaction of `RefundsService.settleIn` ([Fiscal](../fiscal/README.md#online-register), FSC-02); a `pending` or `failed` one records none. A counter refund gets its return receipt from the cash shift ([Fiscal](../fiscal/README.md#counter), FSC-01).

A refund carries `orderId` next to `orderNumber` (FSC-01), so the admin can link to the order's [fiscal documents](../fiscal/README.md).

The queue of received returns that still wait for money, and closing a return without a refund, are on the returns API: [Returns](../orders/returns.md#refund-queue-pay-06) (`GET /returns?refundDue=true`, `POST /returns/{id}/waive-refund`). The waive uses the permission `payments:refund`.

Permission `payments:refund` is new: owner and admin ([Roles](../identity/roles.md)). Florists and couriers get `403`.

Metric `refunds_total{provider, outcome}`; outcome is `completed`, `failed` or `unknown` (the provider did not answer).

Every refund state change writes `state_changes` (entity `refund`; actor `null` for the provider's answer). No outbox event: nothing consumes one yet.

## Decisions (PAY-03)

- One refund is one payment: the money goes back through that payment's provider; an order paid twice needs two refunds.
- Reasons are a fixed enum, not a table: analytics group by them, the UI translates them, each has its own limit.
- The return bound is cumulative and rounded down once: exact when everything is back.
- An unknown provider outcome leaves the refund `pending` and answers `502`: LiqPay has no idempotency key and no way to read refunded amounts.
- Counter refunds need the store's open shift, keep the drawer reconciled, and never go through a provider.
- `payment_total` stays gross; `refund_total` is separate.
- Refunds are written only by `RefundsService`; `pos` registers its drawer in payments.

## Decisions (PAY-06)

- The return limit is per return, not per order: staff refund each return on its own and see how much it still has left. The sum over the order stays the same as before, because the values add up exactly.
- The value is stored on the return when it is received, so it does not change when later returns arrive.
- A return leaves the queue when it is fully refunded or closed without a refund (waived). Waiving only hides it from the queue: a refund for it stays possible later.
- Waiving writes no `state_changes` row, no outbox event and no metric: it moves no money and no state.
- The queue lives in `orders` (it reads returns); the refund writer stays `RefundsService`.

## Decisions (PAY-04)

- A pending refund is settled automatically only from the provider's own record of that refund (`extRef`), never from the state of the whole payment: two partial refunds could not be told apart.
- "Not in the list" is not a failure: a request that timed out may still arrive.

## Decisions (PAY-05)

- A provider that reports only the sum of refunds settles them all or none: an equal sum proves that every one went, any other sum proves nothing about a single refund.
- The sum never settles a refund `failed`: a refund that waits for the merchant's balance may still be paid.

## Not done yet

- Customer email about a refund (a later NTF feature).
- Store credit, gift cards, refund to another payment method.
- Automatic reconciliation of a `pending` LiqPay refund: LiqPay gives no way to read it.
