---
title: Pickup handover
module: pos
kind: reference
audience: [developer]
---

# Pickup handover

Giving a ready pickup order to the customer at the counter. An order paid in the store (`payment_method = in_store`) is paid here, in the open [cash shift](cash-shifts.md), in the same transaction that hands the goods over. An order paid online is handed over without money. Making an order ready (assembling on the POS screen) is in the [order feed](order-feed.md). Overview: [POS module](README.md). Staff steps: [Hand over a pickup order](guides/pickup-handover.md).

## Flow

```mermaid
sequenceDiagram
  participant F as Florist (/pos, tab Pickups)
  participant API as API (pos)
  participant DB as PostgreSQL

  F->>API: GET /pos/locations/{id}/pickups?q=0671234
  API-->>F: ready pickup orders of the store
  F->>API: GET /orders/{number}
  API-->>F: lines, recipient, card message, totals
  F->>API: POST /pos/pickups/{number}/handover { payment: { method, amount } }
  API->>DB: BEGIN, read the order (404 / 403)
  API->>DB: paying? the store's open shift FOR SHARE (none: 409 shift_not_open)
  API->>DB: order FOR UPDATE: ready_for_pickup? paid matches the body? amount = outstanding?
  API->>DB: payment pos_cash / pos_card, completed, order paid, cash operation (payment)
  API->>DB: event complete: order completed, shipment delivered, reservations consumed (sale_online, FIFO cost)
  API->>DB: COMMIT
  API-->>F: 200 the order + the payment (null when it was paid online)
```

[`PosHandovers.handOver`](../../../apps/api/src/pos/pos-handovers.service.ts), in one `db.transaction()`:

1. `OrdersService.locateByNumber`: the order by number, without a lock, to learn its store (`404` unknown number).
2. `assertLocationAccess(user, locationId)`: `403` outside the user's locations.
3. With a `payment` in the body: `CashShifts.lockOpenShift` takes the store's open shift `FOR SHARE`; none is `409 shift_not_open` ([Cash shifts](cash-shifts.md#locking)).
4. `OrderTransitions.lockForHandover` locks the order `FOR UPDATE` and the checks run in this order:
   1. the order is `ready_for_pickup`, else `409 pickup_not_ready` (the message names the state);
   2. paid and a `payment` in the body: `409 order_already_paid`;
   3. unpaid and no `payment`: `409 payment_required`;
   4. `amount` equals the outstanding amount (`total - payment_total`), else `409 pos_total_changed` with the new outstanding amount in `total` and the cash due in `cashDue`;
   5. for cash, `payment.cashDue` equals the outstanding amount rounded to the shift's step ([Cash rounding](cash-shifts.md#cash-rounding-pos-07)), else `409 pos_total_changed`; a cash due of 0 is `409 cash_rounds_to_zero`.
5. `PaymentsService.recordCounterPayment` for the outstanding amount, with the cash rounding of a cash payment ([Payments](../payments/payments.md#counter-payments)), then `CashShifts.recordPayment` writes its `payment` operation in the shift.
6. `OrderTransitions.changeState(…, 'complete')`: the order becomes `completed`, the shipment `delivered`, the reservations are consumed with movement type `sale_online` and the FIFO cost is written to the lines. Short stock is `409 insufficient_stock` and nothing is written.
7. `OrdersService.viewById`: the staff view returned with the payment.

## Rules

- **Permission:** `pos:sell` (owner, admin, florist; not courier), session only, see [roles](../identity/roles.md). The order detail on the screen comes from `GET /orders/{number}` (`orders:read`).
- **Location:** `assertLocationAccess` on the order's store. The list: an active store the user may access (`404` for a warehouse or unknown id, `403` no access).
- **Only `ready_for_pickup`** orders are handed over. A `confirmed` or `assembling` order is not; a `pickup_expired` order is not either (its reservation was released: sell the goods as a [quick sale](quick-sale.md)).
- **Money only for an unpaid order, always the whole outstanding amount.** No split or partial payment. `payment.amount` (money string, `> 0`) is what the screen showed.
- **A shift is needed only when money is taken.** An order paid online is handed over with no open shift.
- **No email:** completing a pickup sends no notification.
- **Movement type stays `sale_online`** (channel `online`); the payment method shows where the money came in.

## `complete` needs a paid order

`OrderTransitions.changeState` refuses `complete` of an order whose `payment_state` is not `paid` with `409` code `payment_required` (constant `PAYMENT_REQUIRED`). The check runs after the state machine check, so a wrong state is still `Cannot apply complete …`. It applies to every caller, also `POST /orders/{number}/transitions` ([Orders](../orders/order-states.md#ordertransitions)). Before POS-05 an unpaid pickup order could be completed with no payment and stayed `pending` forever. Courier orders are always paid online before they are confirmed, so they are not affected.

## Idempotency

By state, no key. The order row lock serializes two handovers of one order; the second finds it `completed` and gets `409 pickup_not_ready`, so money is never taken twice (the e2e test proves one payment). The screen reloads the order and shows it as handed over.

## Locking

Lock order: **shift, order, stock** (a sale: key, shift, stock; close and cash operations: only the shift; pickup expiry and cancel: order, stock). The order is read without a lock first to learn its store, then the shift is locked, then the order. No cycle, so no deadlock.

## API

Tag `pos`, permission `pos:sell`, `401` without a session. Money fields are strings of minor units.

| Method | Path                                  | What                                                                                                                                                                                                                                                                                                                                           |
| ------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/pos/locations/{locationId}/pickups` | query `q?` (1 to 100, trimmed), `limit?`, `cursor?` → cursor page of `PosPickup`, oldest first (keyset on the order id); `400`, `401`, `403`, `404` (not an active store)                                                                                                                                                                      |
| `POST` | `/pos/pickups/{number}/handover`      | body `{ payment?: { method: pos_cash or pos_card, amount, cashDue? } }` → `200 { order: StaffOrder, payment: StaffPayment or null }`; `400`, `403`, `404`, `409` (`pickup_not_ready`, `payment_required`, `order_already_paid`, `pos_total_changed` with `total` and `cashDue`, `cash_rounds_to_zero`, `shift_not_open`, `insufficient_stock`) |

`PosPickup`: `number`, `contactName`, `contactPhone`, `recipientName`, `recipientPhone` (null without a recipient), `isAnonymous`, `paymentMethod`, `paymentState`, `total`, `outstanding`, `itemCount` (the number of order lines), `pickupExpiresAt`, `placedAt`.

`q` matches, case-insensitive: the order number (prefix), the contact or recipient name (contains) and, when it is written like a phone (no letters, at least 3 digits), the digits of the contact or recipient phone (contains). `%` and `_` are literal.

[`OrdersService.readyPickups`](../../../apps/api/src/orders/orders.service.ts) reads the page. The recipient lives in `shipments` (module `fulfillment`), so the name and phone come through `ShipmentsService.recipientsForOrders`, and the search by recipient through `ShipmentsService.pickupOrderIdsByRecipient`, not by a join.

`POST /orders/{number}/transitions { complete }` gains `409 payment_required` for an unpaid order.

## Admin

`/pos?store=<id>&tab=sale|pickups`: two tabs under the shift bar, **Sale** and **Pickups**. Code: [`pickup-desk.tsx`](../../../apps/admin/src/components/pos/pickup-desk.tsx), [`pickup.ts`](../../../apps/admin/src/pos/pickup.ts), [`pos-pickups.functions.ts`](../../../apps/admin/src/server/pos-pickups.functions.ts), the `tab` parameter in [`search.ts`](../../../apps/admin/src/pos/search.ts).

- **Pickups:** search (number, phone or name) and the list of ready orders: amount to pay or "Paid online", deadline, an overdue mark, the recipient, "Anonymous".
- **Order card:** lines, recipient, card message, totals. Cash or card, for cash the received amount and the change; buttons "Take payment and hand over" or "Hand over". Without an open shift a hint replaces the payment button.
- **After the handover:** "Order handed over" and "Back to pickups".
- **Errors:** total changed: the order is reloaded with the new amount; not ready, already paid or payment required: reload; shift not open: hint and the shift is reloaded; stock: the stock error.

## Invariants

Checked by `pnpm db:verify` ([`invariants.ts`](../../../apps/api/src/seed/invariants.ts)):

- `completed_orders_are_paid`: a `completed` order has `payment_state = paid` and `payment_total >= total`;
- `counter_payments_on_in_store_orders`: a `pos_cash` / `pos_card` payment belongs to an `in_store` order (a counter sale or an in-store pickup);
- `pos_payments_have_cash_operation` ([Cash shifts](cash-shifts.md#invariants)) covers the cash operation of a handover payment.

A dev database with pickups completed unpaid before POS-05 fails the first one: reseed it.

## Decisions

- **Handover is a POS route that composes,** like the sale: no new tables, no migration.
- **`complete` needs a paid order,** for every caller, to close the hole above.
- **Idempotency by state,** the same pattern as opening and closing a shift.
- **The pickup list is its own route,** not a `q` on `GET /orders`: it returns what the counter needs per row and searches the recipient.

## Not done yet

- The seed places no online orders, so it hands nothing over: PLT-21 (Seed: online orders through checkout) will hand over in-store pickups through `PosHandovers`.
- Re-opening a `pickup_expired` order, split or partial payment, a tip, discounts at the handover.
- Refunds (PAY-03, ORD-04). A handover paid in the store gets a sale receipt through the [fiscal module](../fiscal/README.md) (FSC-01).
