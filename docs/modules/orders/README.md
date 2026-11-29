---
title: Orders
module: orders
kind: overview
audience: [developer]
---

# Orders

What a customer bought, from which store, at which price. A cart (ADR-9) becomes an order at checkout; from then on the order keeps its own snapshot of names, SKUs and prices, so catalog changes never rewrite history. Every discount or charge is a separate adjustment row with its level and source.

Roadmap: ORD-01 ([#55](https://github.com/DevAgassi/flower-network/issues/55)) in [ROADMAP.md](../../../ROADMAP.md) · Spec: [init.md §4.5.3–4.5.6, ADR-2, ADR-3](../../../init.md)

## Pieces

| Piece                                                         | Code                                                                        | Reference                            |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------ |
| Tables `orders`, `order_items`, `order_adjustments`           | [`orders.schema.ts`](../../../apps/api/src/orders/orders.schema.ts)         | [Orders](orders.md#tables)           |
| `OrdersService`: place from cart, guest view, staff reads     | [`orders.service.ts`](../../../apps/api/src/orders/orders.service.ts)       | [Orders](orders.md#placing-an-order) |
| `buildOrderRows`: pure mapping of a quote to the order's rows | [`order-snapshot.ts`](../../../apps/api/src/orders/order-snapshot.ts)       | [Orders](orders.md#snapshot)         |
| Endpoints `/orders`                                           | [`orders.controller.ts`](../../../apps/api/src/orders/orders.controller.ts) | [Orders](orders.md#endpoints)        |

Tests: [`order-snapshot.spec.ts`](../../../apps/api/src/orders/order-snapshot.spec.ts), [`orders.e2e-spec.ts`](../../../apps/api/test/orders.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  web[storefront checkout<br/>STF-03] -- X-Cart-Token --> ctl[OrdersController]
  guest[guest status page] -- X-Order-Token --> ctl
  admin[staff] -- session, orders:read --> ctl
  ctl --> svc[OrdersService]
  svc -->|checkout / complete in one tx| cart[CartService]
  cart -->|quote| pr[PriceCalculator]
  svc -->|variantSummaries| cat[CatalogService]
  svc --> db[(orders, order_items,<br/>order_adjustments)]
```

## Rules

- An order is created only from a cart, in the cart's checkout transaction (`CartService.checkout` → write → `complete`).
- Totals come from the `PriceCalculator` quote computed in that transaction; the order adds nothing up itself (rule §8.8).
- The internal `id` is never shown: customers and staff see `number`, the guest link carries `token`.
- States are only initialised here (`placed`, `pending`); changing them is the state machine's job (ORD-02), never a direct `UPDATE`.
- Staff reads require `orders:read` and are limited to the user's locations; costs need `inventory:costs`.

## Not yet

- State machine and `state_changes`: ORD-02, ORD-05. Stock reservations at placement: ORD-03.
- `OrderUpdater` recalculating totals after a change: ORD-06.
- Payments and payment method: PAY-01. Shipments, delivery cost, recipient, slots: FUL-01…FUL-04 (`shipment_id` on adjustments arrives with shipments).
- Customer accounts (`customer_id`): IAM-03. POS sales (`channel = pos`): POS-01.
- Outbox events on placement; an admin orders screen; seed orders.

See also: [Journal](journal.md).
