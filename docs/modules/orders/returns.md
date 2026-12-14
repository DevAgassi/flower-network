---
title: Returns
module: orders
kind: reference
audience: [developer]
---

# Returns

ORD-04 ([#74](https://github.com/DevAgassi/flower-network/issues/74)). Goods come back to the shop: a failed courier delivery, a complaint, an unused item. A **return authorization** (`RA-<n>`) records what comes back from one order, why, and what happens to each line. Receiving it posts the stock movements and fixes the costs. The money goes back through a [refund](../payments/refunds.md) (PAY-03). Staff steps: [Process a return](guides/returns.md).

Code: [`returns.service.ts`](../../../apps/api/src/orders/returns.service.ts) (`ReturnsService`, the only writer of `return_authorizations.state`), [`returns.controller.ts`](../../../apps/api/src/orders/returns.controller.ts), [`returns.contract.ts`](../../../apps/api/src/orders/returns.contract.ts), the pure [`return-plan.ts`](../../../apps/api/src/orders/return-plan.ts) and [`return-state-machine.ts`](../../../apps/api/src/orders/return-state-machine.ts), tables in [`orders.schema.ts`](../../../apps/api/src/orders/orders.schema.ts). Migration `0039_order_returns.sql`.

## Data

**`return_authorizations`**: `id` (UUIDv7), `number` (identity column, shown as `RA-<n>`), `order_id`, `location_id` (copied from the order, whose location never changes, ADR-2), `state`, `reason`, `note`, `total_cost` (minor units, set on receive), `refund_value`, `refunded`, `refund_waived_at`, `refund_waived_by`, `refund_waive_note`, `created_by`, `received_by`, `received_at`, `cancelled_at`, `created_at`, `updated_at`.

- Enum `return_authorization_state`: `authorized` (default), `received`, `cancelled`.
- Enum `return_reason`: `quality`, `damaged`, `wrong_item`, `delivery_failed`, `changed_mind`, `other`.
- CHECK `return_authorizations_total_cost`: `total_cost >= 0`.
- CHECK `return_authorizations_received_fields`: `total_cost`, `received_at` and `received_by` are set exactly when the state is `received`.
- CHECK `return_authorizations_cancelled_at`: `cancelled_at` is set exactly when the state is `cancelled`.
- Unique index on `number`; indexes `(order_id, id)`, `(location_id, id)`, `(state, id)`.
- PAY-06 columns (migrations `0046_return_refund_queue`, `0047_return_refund_backfill`): `refund_value` is what the customer may get back for this return, set on receive as the growth of the order's `returnedValue` (the values of an order's received returns add up exactly; 0 until received). `refunded` is the sum of the pending and completed refunds with this return; only `RefundsService` writes it, through `ReturnsService.addRefunded`, under the return's row lock. `refund_waived_at`, `refund_waived_by` and `refund_waive_note` record "closed without refund".
- CHECK `return_authorizations_refund_value` (`refund_value >= 0`), `return_authorizations_refunded` (`0 <= refunded`), `return_authorizations_refund_waived` (the three waive columns are set together). Partial index `return_authorizations_refund_due_idx` serves the queue.
- The backfill `0047` is custom SQL: a plpgsql mirror of `returnedValue`, taking an order's returns in received order. `refunded` is filled by spreading the order's pending and completed `return` refunds over its returns in that order, each up to its value: before PAY-06 the limit was per order, so a refund linked to one return could cover another's value.

**`return_items`**: `id`, `return_authorization_id` (cascade delete), `position`, `order_item_id`, `qty`, `decision`, `cost` (null until received, and null for `not_returned`).

- Enum `return_decision`: `restock`, `write_off`, `not_returned` (the values live in `RETURN_DECISIONS` in `return-plan.ts`).
- CHECK `return_items_qty`: `qty > 0`. CHECK `return_items_cost`: `cost >= 0`.
- Unique index `return_items_line_decision_unique` on `(return_authorization_id, order_item_id, decision)`: one line and decision appear on one item only. Index on `order_item_id`.

The migration also adds `returned` to the enums `order_state`, `order_shipment_state` and `shipment_state`, and `return` to `state_change_entity`.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> authorized: POST /returns
  authorized --> authorized: PATCH
  authorized --> received: receive
  authorized --> cancelled: cancel
```

`received` and `cancelled` are final ([`return-state-machine.ts`](../../../apps/api/src/orders/return-state-machine.ts): events `receive` and `cancel`, both from `authorized`). Editing an `authorized` return does not move its state. Creating a return moves no stock.

## Decisions per item

What an item's decision does when the return is received, at the order's location with `source = return/<id>`:

- `restock`: one `return` movement (+) per component; it creates a new batch at the sale's unit cost. For an unused vase, a card, a stocked bouquet that is fine.
- `write_off`: the same `return` movement, then a `write_off` movement (−) taken from the batch that `return` just created (`fromLine`, see [Ledger](../inventory/ledger.md#applymovements)). Net stock is unchanged, but the ledger and the waste see the loss at its cost. The usual case for wilted flowers.
- `not_returned`: no movement. The customer keeps or discards the goods; a [refund](../payments/refunds.md) is the only consequence. Its cost is `null`.

The movement `reason` is the return's reason. The item `cost` is pieces × sale-basis unit cost; the return's `total_cost` is the sum of its item costs.

## Sale basis

Sale movements are not linked to order lines, only to the order. The consumed reservations are: they say which variants each line took. [`StockReservations.saleBasis(db, source)`](../inventory/reservations.md) builds, per order line, a list of components (`SaleComponent` in [`sale-basis.ts`](../../../apps/api/src/inventory/sale-basis.ts), pure `buildSaleBasis`):

- `variantId` and `qty`: the pieces of that variant the whole line consumed;
- `unitCost`: the **average unit cost** of that variant over all sale movements of the order (sum of `qty × unit_cost` of the consumed batch shares ÷ pieces, rounded half up);
- `receivedAt`: the **earliest `received_at`** of the batches the sale consumed.

A returned piece comes back as a new batch with that unit cost and date. Pieces of one variant sold in one order are indistinguishable, so every return of the order books the same cost; the date keeps FIFO honest (returned flowers are at least that old, so they are sold or written off first).

- A kit or a custom bouquet returns its **components in proportion**: a line of 2 kits that consumed 6 roses returns 3 roses per kit. The consumed quantity must divide by the line quantity, otherwise the planner throws (a bug, not a client error).
- **Restock rule** (`isRestockable`): only a line of kind `variant` whose sale consumed exactly its own variant. A kit or a custom bouquet was assembled and cannot be taken apart, so it can only be `write_off` or `not_returned`.
- A reserved variant without sale shares is inconsistent data: `buildSaleBasis` throws a plain `Error`.

## The order

- A return can be created for an order in `in_delivery` or `completed` (the sale is posted); any other state is `409` `order_not_returnable`.
- Order event **`return`**: `in_delivery`, `completed` → **`returned`** (terminal), system only. `ReturnsService.receive` applies it through `OrderTransitions.changeState` when `isFullyReturned` holds: the `restock` and `write_off` items of all received returns cover every line quantity. `not_returned` items do not count.
- The shipment follows (event `return`, `shipped` or `delivered` → `returned`): [States and transitions](order-states.md#fulfilment-state), [Shipments](../fulfillment/shipments.md#states).
- A partial return leaves the order state as it is.
- Receiving does not move money: payment state and order totals do not change. The customer is paid back by a separate [refund](../payments/refunds.md) with reason `return`, linked to the received return and bounded by the value of that return (`refund_value - refunded`; the value comes from `ReturnsService.returnedValue` over all received returns of the order). No stock consequence in `OrderTransitions` for `return`: the movements are the return's own.
- The transition emits the existing outbox message `orders.state-changed` (not for channel `pos`). No new event.

## Validation and error codes

Checked on create, on edit and again on receive (another return may have been received meanwhile), in this order:

1. Order lookup by number: unknown → `400` ("Unknown order"). Location outside the user's scope → `403`.
2. Order state not `in_delivery` or `completed` → `409` code `order_not_returnable`.
3. Archived location → `400`.
4. Reason `other` without a non-blank note → `400`.
5. An item whose `orderItemId` is not a line of the order → `400`.
6. `restock` of a line that cannot be restocked → `400` code `not_restockable` (body lists `orderItemIds`).
7. `restock` or `write_off` of a line whose sale left no consumed reservation (or a component that is not a whole number of pieces per unit) → `409` code `no_sale_record` (body lists `orderItemIds`). It means inconsistent data and is logged as an error; it is refused here so that receive never fails half way.
8. Quantity above the open quantity of a line → `409` code `return_qty_exceeded` (body lists `items` with `requested` and `returnable`).

The **open quantity** of a line is its quantity minus the items of the order's other `authorized` and `received` returns, whatever their decision. Quantities of one line are summed across its decisions. Request limits (zod): 1 to 200 items, `qty` 1 to 1,000,000, a note of 1 to 2000 characters, no repeated `(orderItemId, decision)`.

Edit and receive of a return that is not `authorized`: `409`. Receive of a cancelled return: `409`. Cancel of a received return: `409`. Unknown return id: `404`.

## Locks and idempotency

Lock order, always: the **order row**, then the **return row**, then stock (inside the ledger), then `OrderTransitions` (which locks the same order row again). A return row is never locked before its order row, so the quantity checks of all returns of one order serialize on the order: two florists cannot return the same rose twice. Create locks the order row. Only `cancel` takes the return row alone: it touches neither the order nor the stock.

- `receive` of a received return answers `200` with the return unchanged, nothing written twice.
- `cancel` of a cancelled return answers `200` unchanged.
- Create needs no idempotency key, like a write-off draft: an authorized return moves no stock and no money ([CLAUDE.md](../../../CLAUDE.md) asks for a key only there). A repeated `POST /returns` makes a second authorized return; it holds its pieces against the quantity limit until staff cancel it. Receive is idempotent by the return id.

## State history

Every change of a return writes a `state_changes` row with `entity_type = return` ([State history](order-states.md#state-history)): creation `null → authorized`, `receive`, `cancel`. A receive that returns the order also writes the `order` and `shipment` rows.

## API

Controller [`returns.controller.ts`](../../../apps/api/src/orders/returns.controller.ts), tag `returns`. All routes need a session; staff are limited to the locations they work at (`403` otherwise; a list without access to any location is empty).

- `GET /returns`: `orders:read`. Cursor page, newest first, without items (`itemCount`, `totalCost`). Query: `limit`, `cursor`, `state`, `locationId`, `orderNumber`. `200`, `400`, `401`, `403`.
- `GET /returns/{id}`: `orders:read`. One return with its items (product name, SKU, kind, quantity, decision, cost). `200`, `400`, `401`, `403`, `404`.
- `POST /returns`: `orders:return`. Body: `orderNumber`, `reason`, optional `note`, `items` (`orderItemId`, `qty`, `decision`). `201`, `400`, `401`, `403`, `409`.
- `PATCH /returns/{id}`: `orders:return`. Any of `reason`, `note` (`null` clears it), `items` (replaces the whole list); at least one field. `200`, `400`, `401`, `403`, `404`, `409`.
- `POST /returns/{id}/receive`: `orders:return`. The goods are back. `200`, `400` (archived location, an item not valid any more), `401`, `403`, `404`, `409`.
- `POST /returns/{id}/cancel`: `orders:return`. `200`, `400`, `401`, `403`, `404`, `409`.

- `GET /returns?refundDue=true`: `orders:read`. Only the [refund queue](#refund-queue-pay-06).
- `POST /returns/{id}/waive-refund`: `payments:refund` (owner, admin). Body `{ note }` (1 to 500 characters). `200` the return, `400`, `401`, `403`, `404`, `409` codes `return_not_received`, `nothing_to_refund` (`refundDue` is 0: nothing left of the return's value, or the order no longer holds the customer's money). A repeat answers `200` unchanged and keeps the first note.

Permissions: `orders:return` is held by the owner, admin and florist, not by the courier ([Roles](../identity/roles.md)). Costs (`totalCost`, item `cost`) are `null` without `inventory:costs`. The response carries `number` as `RA-<n>`, `orderNumber` and `itemCount` in the list.

## Refund queue (PAY-06)

Code: pure [`return-refund-due.ts`](../../../apps/api/src/orders/return-refund-due.ts), `ReturnsService`. Return views (list and one) carry `refundValue`, `refunded`, `refundDue`, `refundWaivedAt`, `refundWaivedBy` (`{ id, name }` or `null`) and `refundWaiveNote`.

- `refundDue` is `min(refundValue - refunded, payment_total - refund_total)`, and 0 unless the return is received, not waived, and the order still holds money.
- `GET /returns?refundDue=true` lists the returns that match: received, not waived, `refund_value > refunded`, the order's `payment_state` is `paid` or `partially_refunded` and `payment_total > refund_total`.
- `POST /returns/{id}/waive-refund` takes a return off the queue ("closed without refund", for example the customer refused the money). It does not forbid a refund later. It writes no `state_changes` row, no outbox event and no metric.
- The refund itself is made in [Refunds](../payments/refunds.md#reasons-and-limits); the admin opens the form with the order and the return filled in. Staff steps: [Refund a customer](../payments/guides/refunds.md).

## Decisions (ORD-04)

| Question              | Decision                                                                                                                               | Why                                                                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reasons               | Enum `return_reason` per return: `quality`, `damaged`, `wrong_item`, `delivery_failed`, `changed_mind`, `other` (`other` needs a note) | Same as write-off reasons: analytics group by a fixed set, the staff UI translates it from the catalog. A lookup table would need CRUD and translations for six values nobody edits |
| Steps                 | `authorized` → `received` / `cancelled`, like a write-off draft and post                                                               | The return can be recorded before the goods arrive (phone complaint, courier on the way back). Receive and cancel are idempotent                                                    |
| Quantity limit        | Per line: items of `authorized` and `received` returns ≤ line quantity, checked under the order's row lock                             | Two florists cannot return the same rose twice                                                                                                                                      |
| Cost basis            | Average per variant over the order's sale, earliest batch date                                                                         | No movement-to-line link exists; adding one would need a backfill that guesses by id order. The average is exact for a one-batch sale and stable across several returns             |
| Write-off of a return | `return` and `write_off` with `source = return`, the write-off taken from the batch the return created (`fromLine`)                    | Net stock unchanged, but the ledger and the waste see the loss and its cost                                                                                                         |
| Order state           | New `returned` state, applied by the system                                                                                            | A failed delivery otherwise has no exit from `in_delivery`                                                                                                                          |
| Permission            | New `orders:return`: owner, admin, florist. Reads: `orders:read`                                                                       | Returns are counter work; couriers bring the goods to a florist                                                                                                                     |
| Where                 | Inside the `orders` module (`orders/returns*`)                                                                                         | Returns read order lines; modules never query each other's tables                                                                                                                   |
| Outbox                | No new event; the order's `return` transition already emits `orders.state-changed`                                                     | No consumer yet (ANL reads tables or calls the service)                                                                                                                             |

## Seed and invariants

The demo simulation books returns and failed deliveries; `pnpm db:verify` checks the return rules: see [Seed data](../platform/seed-data.md#returns); refunds of returns are seeded too ([Refunds](../payments/refunds.md)).

## Not done yet

- Automatic refund of a received return, and a customer notice that it is waiting.
- Exchanges (return one bouquet, give another).
- Customer-initiated return requests on the storefront, customer emails about a return.
- A return window (days after the sale), approval by an admin, per-role limits.
- Returning to another store than the order's (ADR-2: one location per order).
- Taking a returned bouquet apart to restock its flowers.
- No outbox event of its own.
