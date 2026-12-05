---
title: POS
module: pos
kind: overview
audience: [developer]
---

# POS

The point of sale at the counter of a store. A customer takes goods from the shelf, pays at once and leaves. The sale is an ordinary [order](../orders/README.md) of channel `pos`, so revenue, FIFO cost, stock movements and later analytics are counted in one place. The florist works on the `/pos` screen of the admin ([ADR-14](../../../init.md)).

Roadmap: POS-01 ([#68](https://github.com/DevAgassi/flower-network/issues/68)), POS-02 ([#69](https://github.com/DevAgassi/flower-network/issues/69)) in [ROADMAP.md](../../../ROADMAP.md) · Spec: [init.md §4.5.8, §4.9, ADR-14](../../../init.md)

## Pieces

| Piece                                                   | Code                                                                                                                                                                            | Reference                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `PosSales`: sell, product search                        | [`pos-sales.service.ts`](../../../apps/api/src/pos/pos-sales.service.ts)                                                                                                        | [Quick sale](quick-sale.md)                |
| Endpoints `/pos`                                        | [`pos.controller.ts`](../../../apps/api/src/pos/pos.controller.ts), [`pos.contract.ts`](../../../apps/api/src/pos/pos.contract.ts)                                              | [Quick sale](quick-sale.md#api)            |
| `CashShifts`: open, close, cash in and out, reports     | [`cash-shifts.service.ts`](../../../apps/api/src/pos/cash-shifts.service.ts), [`cash-summary.ts`](../../../apps/api/src/pos/cash-summary.ts)                                    | [Cash shifts](cash-shifts.md)              |
| Tables `cash_shifts`, `cash_operations`                 | [`pos.schema.ts`](../../../apps/api/src/pos/pos.schema.ts)                                                                                                                      | [Cash shifts](cash-shifts.md#data)         |
| Shift routes `/pos/shifts`, `/pos/locations/{id}/shift` | [`pos.controller.ts`](../../../apps/api/src/pos/pos.controller.ts)                                                                                                              | [Cash shifts](cash-shifts.md#api)          |
| Admin: shift bar on `/pos`, history on `/pos/shifts`    | admin routes `/pos`, `/pos/shifts`, `/pos/shifts/$id`                                                                                                                           | [Cash shifts guide](guides/cash-shifts.md) |
| Order, counter payment, `sell` event                    | [Orders](../orders/orders.md#counter-sales-pos), [Payments](../payments/payments.md#counter-payments), [Shipments](../fulfillment/shipments.md#states)                          | [Quick sale](quick-sale.md#flow)           |
| Admin screen `/pos`, server functions, ticket logic     | [`pos.tsx`](../../../apps/admin/src/routes/_app/_authed/pos.tsx), [`pos.functions.ts`](../../../apps/admin/src/server/pos.functions.ts), [`pos/`](../../../apps/admin/src/pos/) | [Guide](guides/quick-sale.md)              |

Tests: [`pos.contract.spec.ts`](../../../apps/api/src/pos/pos.contract.spec.ts), [`pos.e2e-spec.ts`](../../../apps/api/test/pos.e2e-spec.ts) (needs PostgreSQL), [`ticket.spec.ts`](../../../apps/admin/src/pos/ticket.spec.ts), [`search.spec.ts`](../../../apps/admin/src/pos/search.spec.ts), [`cash-summary.spec.ts`](../../../apps/api/src/pos/cash-summary.spec.ts), [`pos-shifts.e2e-spec.ts`](../../../apps/api/test/pos-shifts.e2e-spec.ts) (needs PostgreSQL), seed [`shifts.spec.ts`](../../../apps/api/src/seed/simulation/shifts.spec.ts).

## How it fits together

The `pos` module composes: `orders` writes the order, `payments` takes the counter payment, the order state machine moves the order. It owns the cash ledger: a sale needs an open [cash shift](cash-shifts.md) of its store, and each counter payment is copied into the shift as an operation in the same transaction. It lives apart because `payments` already imports `orders`, and `orders` must not import `payments`.

## Not done yet

- Fiscal shift, blind close, several drawers, auto-closing of shifts: see [Cash shifts](cash-shifts.md#not-done-yet).
- Real-time feed of sales: POS-03 ([#70](https://github.com/DevAgassi/flower-network/issues/70)).
- Custom bouquet from components at the counter: POS-04 ([#71](https://github.com/DevAgassi/flower-network/issues/71)).
- Pickup handover with pay on pickup: POS-05 ([#72](https://github.com/DevAgassi/flower-network/issues/72)); it will reuse `recordCounterPayment` and add payment operations to the shift.
- Discounts and promo codes at the counter (proposed POS-06), a customer contact on a sale, split payment, offline mode, fiscal receipt (FSC-01), returns (ORD-04, PAY-03).

The [seed](../platform/seed-data.md) creates shifts and counter sales through `CashShifts` and `PosSales`.

Problems we met: [Journal](journal.md).
