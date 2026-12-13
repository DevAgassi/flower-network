---
title: POS
module: pos
kind: overview
audience: [developer]
---

# POS

The point of sale at the counter of a store. A customer takes goods from the shelf, pays at once and leaves. The sale is an ordinary [order](../orders/README.md) of channel `pos`, so revenue, FIFO cost, stock movements and later analytics are counted in one place. The florist works on the `/pos` screen of the admin ([ADR-14](../../decisions/ADR-014-admin-app.md)).

Roadmap: POS-01 ([#68](https://github.com/DevAgassi/flower-network/issues/68)), POS-02 ([#69](https://github.com/DevAgassi/flower-network/issues/69)), POS-03 ([#70](https://github.com/DevAgassi/flower-network/issues/70)), POS-04 ([#71](https://github.com/DevAgassi/flower-network/issues/71)), POS-05 ([#72](https://github.com/DevAgassi/flower-network/issues/72)) in [ROADMAP.md](../../../ROADMAP.md) · Design: [Quick sale](quick-sale.md), [Cash shifts](cash-shifts.md), [ADR-14](../../decisions/ADR-014-admin-app.md)

## Pieces

| Piece                                                                                       | Code                                                                                                                                                                                                                                  | Reference                                           |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `PosSales`: sell, product search                                                            | [`pos-sales.service.ts`](../../../apps/api/src/pos/pos-sales.service.ts)                                                                                                                                                              | [Quick sale](quick-sale.md)                         |
| Endpoints `/pos`                                                                            | [`pos.controller.ts`](../../../apps/api/src/pos/pos.controller.ts), [`pos.contract.ts`](../../../apps/api/src/pos/pos.contract.ts)                                                                                                    | [Quick sale](quick-sale.md#api)                     |
| `CashShifts`: open, close, cash in and out, reports                                         | [`cash-shifts.service.ts`](../../../apps/api/src/pos/cash-shifts.service.ts), [`cash-summary.ts`](../../../apps/api/src/pos/cash-summary.ts)                                                                                          | [Cash shifts](cash-shifts.md)                       |
| Tables `cash_shifts`, `cash_operations`                                                     | [`pos.schema.ts`](../../../apps/api/src/pos/pos.schema.ts)                                                                                                                                                                            | [Cash shifts](cash-shifts.md#data)                  |
| Shift routes `/pos/shifts`, `/pos/locations/{id}/shift`                                     | [`pos.controller.ts`](../../../apps/api/src/pos/pos.controller.ts)                                                                                                                                                                    | [Cash shifts](cash-shifts.md#api)                   |
| Admin: shift bar on `/pos`, history on `/pos/shifts`                                        | admin routes `/pos`, `/pos/shifts`, `/pos/shifts/$id`                                                                                                                                                                                 | [Cash shifts guide](guides/cash-shifts.md)          |
| Order, counter payment, `sell` event                                                        | [Orders](../orders/orders.md#counter-sales-pos), [Payments](../payments/payments.md#counter-payments), [Shipments](../fulfillment/shipments.md#states)                                                                                | [Quick sale](quick-sale.md#flow)                    |
| `PosHandovers`: hand over a ready pickup order, take payment                                | [`pos-handovers.service.ts`](../../../apps/api/src/pos/pos-handovers.service.ts)                                                                                                                                                      | [Pickup handover](pickup-handover.md)               |
| Routes `/pos/locations/{id}/pickups`, `/pos/pickups/{number}/handover`                      | [`pos.controller.ts`](../../../apps/api/src/pos/pos.controller.ts), [`pos.contract.ts`](../../../apps/api/src/pos/pos.contract.ts)                                                                                                    | [Pickup handover](pickup-handover.md#api)           |
| Admin: Pickups tab on `/pos`                                                                | [`pickup-desk.tsx`](../../../apps/admin/src/components/pos/pickup-desk.tsx), [`pickup.ts`](../../../apps/admin/src/pos/pickup.ts), [`pos-pickups.functions.ts`](../../../apps/admin/src/server/pos-pickups.functions.ts)              | [Pickups guide](guides/pickup-handover.md)          |
| `orders.state-changed` event, `PosFeedPublisher` (outbox to Redis), `PosFeed` (SSE streams) | [`order-events.ts`](../../../apps/api/src/orders/order-events.ts), [`pos-feed-publisher.service.ts`](../../../apps/api/src/pos/pos-feed-publisher.service.ts), [`pos-feed.service.ts`](../../../apps/api/src/pos/pos-feed.service.ts) | [Order feed](order-feed.md#fan-out)                 |
| Routes `/pos/locations/{id}/orders`, `/pos/locations/{id}/feed`                             | [`pos.controller.ts`](../../../apps/api/src/pos/pos.controller.ts), [`pos-queue.service.ts`](../../../apps/api/src/pos/pos-queue.service.ts)                                                                                          | [Order feed](order-feed.md#api)                     |
| Admin: Orders tab, feed hook, proxy route `/api/pos/feed`                                   | [`order-queue.tsx`](../../../apps/admin/src/components/pos/order-queue.tsx), [`use-pos-feed.ts`](../../../apps/admin/src/pos/use-pos-feed.ts), [`api.pos.feed.ts`](../../../apps/admin/src/routes/api.pos.feed.ts)                    | [Orders guide](guides/order-queue.md)               |
| Admin screen `/pos`, server functions, ticket logic                                         | [`pos/index.tsx`](../../../apps/admin/src/routes/_app/_authed/pos/index.tsx), [`pos.functions.ts`](../../../apps/admin/src/server/pos.functions.ts), [`pos/`](../../../apps/admin/src/pos/)                                           | [Guide](guides/quick-sale.md)                       |
| Custom bouquet: `bouquets` in the sale, `kitType` search                                    | [`pos.contract.ts`](../../../apps/api/src/pos/pos.contract.ts), [`pos-sales.service.ts`](../../../apps/api/src/pos/pos-sales.service.ts)                                                                                              | [Quick sale](quick-sale.md#custom-bouquet)          |
| Admin: bouquet builder, bouquet logic                                                       | [`bouquet-builder.tsx`](../../../apps/admin/src/components/pos/bouquet-builder.tsx), [`bouquet.ts`](../../../apps/admin/src/pos/bouquet.ts)                                                                                           | [Guide](guides/quick-sale.md#sell-a-custom-bouquet) |

Tests: [`pos.contract.spec.ts`](../../../apps/api/src/pos/pos.contract.spec.ts), [`pos.e2e-spec.ts`](../../../apps/api/test/pos.e2e-spec.ts) (needs PostgreSQL), [`ticket.spec.ts`](../../../apps/admin/src/pos/ticket.spec.ts), [`bouquet.spec.ts`](../../../apps/admin/src/pos/bouquet.spec.ts), [`search.spec.ts`](../../../apps/admin/src/pos/search.spec.ts), [`cash-summary.spec.ts`](../../../apps/api/src/pos/cash-summary.spec.ts), [`pos-shifts.e2e-spec.ts`](../../../apps/api/test/pos-shifts.e2e-spec.ts) (needs PostgreSQL), seed [`shifts.spec.ts`](../../../apps/api/src/seed/simulation/shifts.spec.ts), [`pos-handover.e2e-spec.ts`](../../../apps/api/test/pos-handover.e2e-spec.ts) (needs PostgreSQL), [`pickup.spec.ts`](../../../apps/admin/src/pos/pickup.spec.ts), [`pos-orders.e2e-spec.ts`](../../../apps/api/test/pos-orders.e2e-spec.ts) (needs PostgreSQL and Redis), [`pos-feed.service.spec.ts`](../../../apps/api/src/pos/pos-feed.service.spec.ts), [`pos-feed-publisher.service.spec.ts`](../../../apps/api/src/pos/pos-feed-publisher.service.spec.ts), [`queue.spec.ts`](../../../apps/admin/src/pos/queue.spec.ts).

## Data

- `cash_shifts`: one cash drawer period of a store (opening cash, who opened and closed it, expected and counted cash at close); at most one open shift per store. Details: [Cash shifts](cash-shifts.md).
- `cash_operations`: every cash movement of a shift: `payment` (one per counter payment), `cash_in`, `cash_out`. Shift totals are computed from these two tables only.
- A counter sale has no table of its own: it is a row of `orders` with channel `pos`, see [Quick sale](quick-sale.md).

## How it fits together

The `pos` module composes: `orders` writes the order, `payments` takes the counter payment, the order state machine moves the order. The [order feed](order-feed.md) shows the store its online orders live and the florist moves them through assembling. The same pieces serve the [pickup handover](pickup-handover.md): an order paid in the store is paid and handed over at the counter. It owns the cash ledger: a sale needs an open [cash shift](cash-shifts.md) of its store, and each counter payment (a sale or a handover) is copied into the shift as an operation in the same transaction. It lives apart because `payments` already imports `orders`, and `orders` must not import `payments`.

## Not done yet

- Fiscal shift, blind close, several drawers, auto-closing of shifts: see [Cash shifts](cash-shifts.md#not-done-yet).
- Cancelling an order from the counter, sound alerts, a courier app: see [Order feed](order-feed.md#not-done-yet).
- Seed handovers of online pickup orders: PLT-21, see [Pickup handover](pickup-handover.md#not-done-yet).
- Discounts and promo codes at the counter, a florist fee or a manual bouquet price (proposed POS-06), a customer contact on a sale, split payment, offline mode, returns (ORD-04, PAY-03). Counter sales, refunds and cash movements are fiscalized by the [fiscal module](../fiscal/README.md) (FSC-01); a printed or QR receipt waits for the real provider (FSC-03).

The [seed](../platform/seed-data.md) creates shifts and counter sales through `CashShifts` and `PosSales`.

Problems we met: [Journal](journal.md).
