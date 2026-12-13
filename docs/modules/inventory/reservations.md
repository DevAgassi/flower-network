---
title: Stock reservations
module: inventory
kind: reference
audience: [developer]
---

# Stock reservations

Issue: [#62](https://github.com/DevAgassi/flower-network/issues/62) (ORD-03). A reservation keeps pieces on the shelf (`physical_qty`) but out of sale (`reserved_qty`), so two customers cannot buy the last bouquet. Availability already subtracts `reserved_qty` ([Availability](availability.md)).

## Data

**`stock_reservations`** — one row per `(source line, stock variant)`: `id` (UUIDv7), `location_id`, `variant_id` (foreign keys), `qty`, `source_type` (enum `stock_source_type`, `order` for orders), `source_id`, `source_line_id`, `state`, `created_at`, `closed_at`.

- `variant_id` is the **stock variant**: for a `made_to_order` kit it is a component, not the kit ([Availability](availability.md)). One order line can therefore have several rows.
- `source_id` and `source_line_id` have no foreign keys: the document feature owns them (for an order, the order and its `order_items` row).
- `state` (enum `stock_reservation_state`): `active`, `released` (given back), `consumed` (turned into a sale).
- CHECK: `qty > 0`; `(state = 'active') = (closed_at is null)`.
- Indexes: `(source_type, source_id)`; partial `(location_id, variant_id)` where `state = 'active'`.
- `location_stocks.reserved_qty` equals the sum of the key's active reservations. Both are written only by `StockReservations`, in the same transaction. The `db:verify` check `reserved_qty_matches_reservations` guards it ([Seed data](../platform/seed-data.md#invariants-pnpm-dbverify)).

## `StockReservations`

[`stock-reservations.service.ts`](../../../apps/api/src/inventory/stock-reservations.service.ts), exported from `InventoryModule`. The service has no endpoint and no transaction of its own: the caller passes `tx` and a `source` (`{ type, id }`). The arithmetic (kit components, demand per key, shortages) is pure, in [`reservation-plan.ts`](../../../apps/api/src/inventory/reservation-plan.ts).

| Method                                   | What                                                                                                                                                                                                                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reserve(tx, source, locationId, lines)` | adds `qty` to `reserved_qty` per key and inserts the rows; returns them. `made_to_order` kits reserve their components; a line may carry explicit `components` instead of a variant (a custom bouquet, POS-04), each reserved as `line qty x component qty`. `409` when stock is short         |
| `release(tx, source)`                    | subtracts the active rows from `reserved_qty` and closes them as `released`                                                                                                                                                                                                                    |
| `saleBasis(db, source)`                  | read only: per order line the variants it consumed with their average unit cost and earliest batch date, from the consumed reservations and the source's sale movements ([`sale-basis.ts`](../../../apps/api/src/inventory/sale-basis.ts)); used by [returns](../orders/returns.md#sale-basis) |
| `consume(tx, source, userId, type)`      | posts one sale movement per active row, subtracts `reserved_qty`, closes the rows as `consumed`; returns the cost per `source_line_id`                                                                                                                                                         |

- **Locking.** Every method takes its `location_stocks` locks through `StockLedger.lockStocks`, once per transaction with all keys at once ([Locking](ledger.md#locking)). `consume` gets them from `applyMovements`.
- **Shortage.** `reserve` checks `physical - reserved` per key under the locks. Short → `409` with the same body as the ledger's `insufficient_stock` (`InsufficientStockException`, see [Ledger](ledger.md)); nothing is written.
- **Consume.** One `sale` movement per reservation row through `applyMovements`, so batches are consumed FIFO ([Stock batches](batches.md)). The cost of a line is the sum over its rows (a kit sums its components). `type` is `sale_online` for orders; `sale_pos` is for POS-01 and POS-04 (the components of a [custom bouquet](../pos/quick-sale.md#custom-bouquet)).
- **No active rows.** `release` and `consume` do nothing (`consume` returns an empty map), so a retried or repeated transition is safe.

Who calls it: [`OrdersService`](../orders/orders.md#placing-an-order) reserves at placement, [`OrderTransitions`](../orders/order-states.md#ordertransitions) releases and consumes.

## Not done yet

- `reserved_qty <= physical_qty` is not enforced. A write-off or a count can lower `physical_qty` below the reservations; `consume` then answers `409` because the physical stock is short.
- POS sales that respect reservations: POS-01.
- The 15-minute hold for online payment: PAY-01. Expiry of a pickup hold is in [Orders](../orders/order-states.md#pickup-expiry), its reminder in [Pickup reminder](../orders/order-states.md#pickup-reminder).
