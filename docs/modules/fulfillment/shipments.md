---
title: Shipments
module: fulfillment
kind: reference
audience: [developer]
---

# Shipments

The shipment of an order: its method, state and address. Overview: [Fulfillment module](README.md).

## Table

`shipments` ([`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)):

| Column                                | Meaning                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `id`                                  | UUIDv7                                                                                   |
| `order_id`                            | the order; unique, so one shipment per order (ADR-2)                                     |
| `location_id`                         | the store that assembles and hands over the order (= the order's store)                  |
| `method`                              | enum `shipment_method`: `pickup`, `courier`                                              |
| `state`                               | enum `shipment_state`: `pending` (default), `ready`, `shipped`, `delivered`, `cancelled` |
| `delivery_address`                    | `varchar(500)`; required for `courier`, null for `pickup`                                |
| `public_metadata`, `private_metadata` | `jsonb`, default `{}`                                                                    |
| `created_at`, `updated_at`            | `timestamptz`                                                                            |

CHECK `shipments_delivery_address`: the address exists exactly when the method is `courier`, and is not blank. Shipments are never deleted.

The address is one text field for now. Coordinates for the zone check (ADR-8) come with FUL-02; slot columns with FUL-03; recipient columns with FUL-04.

## States

A table of events like the [order machines](../orders/orders.md#states), in [`shipment-state-machine.ts`](../../../apps/api/src/fulfillment/shipment-state-machine.ts). Each row lists the states it starts from, the state it leads to and the `methods` it is allowed for (the method guard).

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> ready: ready (pickup)
  pending --> shipped: ship (courier)
  ready --> delivered: deliver
  shipped --> delivered: deliver
  pending --> cancelled: cancel
  ready --> cancelled: cancel
```

| Event     | From               | To          | Method    |
| --------- | ------------------ | ----------- | --------- |
| `ready`   | `pending`          | `ready`     | `pickup`  |
| `ship`    | `pending`          | `shipped`   | `courier` |
| `deliver` | `ready`, `shipped` | `delivered` | any       |
| `cancel`  | `pending`, `ready` | `cancelled` | any       |

`delivered` and `cancelled` are terminal.

## `ShipmentsService`

[`shipments.service.ts`](../../../apps/api/src/fulfillment/shipments.service.ts). Every method runs in the caller's transaction.

- `create(tx, { orderId, locationId, method, address })`: inserts a `pending` shipment.
- `apply(tx, orderId, event)`: locks the shipment row `FOR UPDATE`, asks the machine and updates the state. Returns `{ applied, shipment }`. A refused event does not throw: the caller explains it.
- `forOrder(db, orderId)`: reads the order's shipment.

`FulfillmentModule` exports the service and does not import the orders module; `OrdersModule` imports it.

## How order events drive the shipment

`SHIPMENT_EVENT_OF` in [`order-state-machine.ts`](../../../apps/api/src/orders/order-state-machine.ts) maps each order event to a shipment event:

| Order event                 | Shipment event |
| --------------------------- | -------------- |
| `confirm`, `start_assembly` | none           |
| `mark_ready`                | `ready`        |
| `dispatch`                  | `ship`         |
| `complete`                  | `deliver`      |
| `cancel`, `expire_pickup`   | `cancel`       |

`OrderTransitions.changeState` locks the order, checks the order machine, applies the shipment event in the same transaction, then writes `orders.state` and `orders.shipment_state` together. If the shipment refuses (wrong method), the order is not changed and the API answers `409`:

- `Cannot apply dispatch to a pickup order`
- `Cannot apply mark_ready to a courier order`

Unit tests check that every order event and the shipment machine agree ("order events moving the shipment" in `order-state-machine.spec.ts`).

## Placing

`POST /orders` requires `shipment` in the body ([`orders.contract.ts`](../../../apps/api/src/orders/orders.contract.ts), OpenAPI `ShipmentChoice`):

- `{ "method": "pickup" }`, or
- `{ "method": "courier", "address": "<1–500 characters, trimmed>" }`.

Anything else is `400`. `OrdersService.placeFromCart` creates the shipment (the cart's store, `pending`) in the checkout transaction after the order. An idempotent retry returns the existing order with its own shipment, whatever the retry's body says.

## Views

| View                           | Shipment data                                                        |
| ------------------------------ | -------------------------------------------------------------------- |
| Guest (`GET /orders/guest`)    | `shipmentState`, `shipment: { method, state }`, **no address**       |
| Staff (`GET /orders/{number}`) | `shipment: { method, state, address }`; address is `null` for pickup |
| Summaries (`GET /orders`)      | `shipmentState`                                                      |

The guest view leaves out the address for the same reason as the contact: status links get forwarded.

## Migration backfill

[`0023_shipments.sql`](../../../apps/api/drizzle/0023_shipments.sql) gives each existing order one shipment:

- `in_delivery` orders become `courier` with the address `unknown (placed before FUL-01)`; all others `pickup`;
- the state follows the order state: `ready_for_pickup` to `ready`, `in_delivery` to `shipped`, `completed` to `delivered`, `cancelled` and `pickup_expired` to `cancelled`, the rest to `pending`;
- the shipment id reuses the order's UUIDv7 (PostgreSQL 17 has no `uuidv7()`), then `orders.shipment_state` is set from it.

## Invariants

`pnpm db:verify` checks `orders_have_their_shipment` and `order_state_matches_shipment` ([Seed data](../platform/seed-data.md)). The seed creates no orders.
