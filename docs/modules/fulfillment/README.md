---
title: Fulfillment
module: fulfillment
kind: overview
audience: [developer]
---

# Fulfillment

How an order reaches the customer: picked up at the store or taken by a courier. Each order has exactly one shipment (ADR-2), made at checkout from the cart's store. The shipment has its own state machine, driven only by order events.

Roadmap: FUL-01 ([#56](https://github.com/DevAgassi/flower-network/issues/56)) in [ROADMAP.md](../../../ROADMAP.md) · Spec: [init.md §4.5.3, §4.7, ADR-2](../../../init.md)

## Pieces

| Piece                                                | Code                                                                                       | Reference                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Table `shipments`                                    | [`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)         | [Shipments](shipments.md#table)            |
| Shipment state machine                               | [`shipment-state-machine.ts`](../../../apps/api/src/fulfillment/shipment-state-machine.ts) | [Shipments](shipments.md#states)           |
| `ShipmentsService`: create, apply an event, read one | [`shipments.service.ts`](../../../apps/api/src/fulfillment/shipments.service.ts)           | [Shipments](shipments.md#shipmentsservice) |
| `FulfillmentModule`                                  | [`fulfillment.module.ts`](../../../apps/api/src/fulfillment/fulfillment.module.ts)         | [Shipments](shipments.md#shipmentsservice) |

Tests: [`shipment-state-machine.spec.ts`](../../../apps/api/src/fulfillment/shipment-state-machine.spec.ts), the "order events moving the shipment" cases in [`order-state-machine.spec.ts`](../../../apps/api/src/orders/order-state-machine.spec.ts), [`orders.e2e-spec.ts`](../../../apps/api/test/orders.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  staff[staff] -- order event --> ctl[OrdersController]
  ctl --> tr[OrderTransitions]
  tr -- apply shipment event, same tx --> sh[ShipmentsService]
  tr --> o[(orders.state,<br/>orders.shipment_state)]
  sh --> s[(shipments)]
  place[OrdersService.placeFromCart] -- create, same tx --> sh
```

The dependency points one way: `OrdersModule` imports `FulfillmentModule`, never the reverse. That is why there is no shipment endpoint: staff act on order events, and the order moves its shipment.

## Rules

- One shipment per order, never deleted; it is created in the checkout transaction, right after the order.
- A shipment changes state only through `ShipmentsService.apply`, called by `OrderTransitions` in the order's transaction.
- `orders.shipment_state` is the order-level summary of its shipments and always mirrors the shipment (one shipment today).
- Courier shipments need a delivery address; pickup shipments have none.
- Every store offers both methods for now.

## Not yet

- Address as coordinates, delivery zones and shipping cost (`shipment_id` on adjustments): FUL-02.
- Delivery time slots: FUL-03. Recipient and card message: FUL-04.
- Courier role permissions and a courier app; history of state changes (ORD-05); outbox events (NTF-02).

See also: [Journal](journal.md), [Orders](../orders/README.md).
