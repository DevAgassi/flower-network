---
title: Quick sale
module: pos
kind: reference
audience: [developer]
---

# Quick sale

A counter sale of goods already on the shelf, paid at once, inside an open [cash shift](cash-shifts.md). One request, one transaction; the ticket on the screen is not stored until "Complete sale". Overview: [POS module](README.md). Staff steps: [Sell at the counter](guides/quick-sale.md).

## Flow

```mermaid
sequenceDiagram
  participant UI as /pos (admin)
  participant API as POST /pos/sales
  participant DB as PostgreSQL

  UI->>API: Idempotency-Key, locationId, lines, paymentMethod, expectedTotal
  API->>DB: BEGIN; advisory lock on the key; sale with this key? return it
  API->>DB: store active? shift row FOR SHARE (none: 409 shift_not_open)
  API->>DB: order (channel pos, placed) + items + pickup shipment, reserve stock (FOR UPDATE)
  API->>DB: total = expectedTotal? else 409 pos_total_changed
  API->>DB: payment pos_cash / pos_card, completed, order paid; cash operation (payment)
  API->>DB: event sell: order completed, shipment delivered, reservations consumed (sale_pos, FIFO cost)
  API->>DB: COMMIT
  API-->>UI: 201 the sale
```

[`PosSales.sell`](../../../apps/api/src/pos/pos-sales.service.ts), in one `db.transaction()`:

1. `assertLocationAccess(user, locationId)`: `403` outside the user's locations.
2. `pg_advisory_xact_lock` on the key. Same-key requests queue here, so the second finds the first one's sale.
3. `OrdersService.findPosSale(tx, key)`: a sale with this key exists, so it is returned (`201`, same body, whatever the repeat's body says). Made at another store: `409`.
4. The store is checked active (`404` for a warehouse or unknown id, before any shift check), then `CashShifts.lockOpenShift` takes the store's open shift `FOR SHARE`: none is `409 shift_not_open` ([Cash shifts](cash-shifts.md#locking)).
5. `OrdersService.createPosSale`: the order, its lines, the stock reserved and the pickup shipment ([Orders](../orders/orders.md#counter-sales-pos)).
6. The computed total is compared with `expectedTotal`.
7. `PaymentsService.recordCounterPayment`: the payment for the whole total ([Payments](../payments/payments.md#counter-payments)), then `CashShifts.recordPayment` writes its `payment` operation in the shift.
8. `OrderTransitions.changeState(…, 'sell')`: the order becomes `completed`, the shipment `delivered` (event `hand_over`), the reservations are consumed with movement type `sale_pos` and the FIFO cost is written to the lines. The actor of every `state_changes` row is the cashier.

The stock rows are locked as at online checkout (`StockLedger.lockStocks`), so a counter sale and an online order of the last piece cannot both win; the loser gets `409 insufficient_stock` and nothing is written. Stock goes through a reservation (`reserve` then `consume` in one transaction) to reuse the kit logic (a `made_to_order` bouquet consumes its components) and the locking.

## What is sellable

What the storefront sells: variants that `CatalogService.storefrontVisible` accepts (live, sellable, of an active product) and that have a selling price. A variant hidden online is not sold at the counter. A line outside this set is `409`, the message names the variants. Prices come from the same `PriceCalculator` as the cart; no adjustments (no promotions, no shipping cost: the pickup rate is free).

## Rules

- **Location:** an active store, not a warehouse, that the user may access. Not an active store: `404`; no access: `403`.
- **Lines:** 1 to 100, `qty` 1 to 1000, no variant twice (`400`).
- **Permission:** `pos:sell` (owner, admin, florist; not courier), see [roles](../identity/roles.md).
- **Open shift:** the store must have one, for cash and for card. An idempotent repeat of a sale is returned before the shift check, also after the shift closed.
- **Payment:** `pos_cash` or `pos_card`, always the whole total. No split payment. The change of a cash sale is shown on the screen only and is not stored.
- **No contact:** the order has `contact: null`; the notifier sends nothing for `sell`.
- **`expectedTotal`** (minor units, required): the total shown to the customer. A different computed total (a price changed meanwhile) is `409` with code `pos_total_changed` and the new `total`; the transaction rolls back and nothing is written. The customer never pays a different amount than shown.
- **Idempotency key** (rule §8.7): header `Idempotency-Key`, a UUID, required (`400` when missing or malformed). Stored in `orders.pos_sale_key`. The screen makes a new key per ticket and keeps it across retries of that ticket.

## API

Tag `pos`, both routes need `pos:sell` (shift routes: [Cash shifts](cash-shifts.md#api)) (`401` without a session).

| Method | Path                                   | What                                                                                                                                                                                                           |
| ------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/pos/sales`                           | header `Idempotency-Key`; body `{ locationId, lines: [{ variantId, qty }], paymentMethod, expectedTotal }` → `201` the staff order view (channel `pos`) plus `payment`; `400`, `403`, `404`, `409` (see below) |
| `GET`  | `/pos/locations/{locationId}/products` | query `q?`, `limit?`, `cursor?` → cursor page of `{ variantId, productName, label, sku, unitPrice, kitType, availableQty }`; `400`, `403`, `404` (not an active store)                                         |

`409` of `POST /pos/sales`: `insufficient_stock` (the ledger body), items not for sale, `pos_total_changed` (with `total`), the key was used at another store, `shift_not_open` (the store has no open shift, or it closed while the sale waited).

`GET /orders` and `GET /orders/{number}` list and show POS sales (`channel: 'pos'`).

### Product search

`PosSales.products` uses `CatalogService.counterVariants`: the variants above, newest first (keyset on the variant id, `paginationQuery`, `toPage`). `q` (1 to 100 characters) matches the product name or the SKU, case-insensitive; omitted lists everything. A master variant is listed only while the product has no other live variant. `label` holds the option values in the order of the product's option types. `availableQty` is what the store can sell now, from `AvailabilityService` (a `made_to_order` bouquet: how many its components make); `0` is listed, not hidden.

## Invariants

Checked by `pnpm db:verify` ([`invariants.ts`](../../../apps/api/src/seed/invariants.ts)):

- a `pos` order is `completed`, `paid`, has `payment_total = total`, a `pos` payment of method `pos_cash` or `pos_card`, its sale key and no contact;
- a `sale_pos` movement comes from a `pos` order and a `sale_online` one from an `online` order;
- an `online` order has the name and phone of its buyer;
- every `pos_cash` / `pos_card` payment has one `payment` operation in a shift of the store (`pos_payments_have_cash_operation`, [Cash shifts](cash-shifts.md#invariants)).

The database enforces the first and the last: CHECK `orders_pos_sale_key` (`channel = 'pos'` exactly when the key is set), CHECK `orders_contact`, unique index `orders_pos_sale_key_unique`.

## Decisions

- **The sale is an order** (init.md §4.5.8), not a separate table: one place for revenue, cost and stock.
- **No contact needed:** a walk-in customer is anonymous, so `contact_name` and `contact_phone` are nullable for channel `pos` only.
- **`sell` is a system event of the order machine,** not a staff one (not in `STAFF_ORDER_EVENTS`): only the POS creates such orders.
- **Same catalog as the storefront:** one rule for what is sold.
