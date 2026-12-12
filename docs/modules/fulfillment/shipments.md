---
title: Shipments
module: fulfillment
kind: reference
audience: [developer]
---

# Shipments

The shipment of an order: its method, state, address and delivery point. Overview: [Fulfillment module](README.md).

## Table

`shipments` ([`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)):

| Column                                    | Meaning                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `id`                                      | UUIDv7                                                                                                 |
| `order_id`                                | the order; unique, so one shipment per order (ADR-2)                                                   |
| `location_id`                             | the store that assembles and hands over the order (= the order's store)                                |
| `method`                                  | enum `shipment_method`: `pickup`, `courier`                                                            |
| `state`                                   | enum `shipment_state`: `pending` (default), `ready`, `shipped`, `delivered`, `cancelled`, `returned`   |
| `delivery_address`                        | `varchar(500)`; required for `courier`, null for `pickup`                                              |
| `delivery_latitude`, `delivery_longitude` | the delivery point; courier only; null on courier shipments placed before FUL-02                       |
| `recipient_name`, `recipient_phone`       | `varchar(200)`, `varchar(32)`; who receives the order; both null (the contact receives it) or both set |
| `card_message`                            | `varchar(500)`, null or not blank; line breaks allowed                                                 |
| `is_anonymous`                            | `boolean not null default false`; do not reveal the sender to the recipient                            |
| `public_metadata`, `private_metadata`     | `jsonb`, default `{}`                                                                                  |
| `created_at`, `updated_at`                | `timestamptz`                                                                                          |

CHECK `shipments_delivery_address`: the address exists exactly when the method is `courier`, and is not blank. CHECK `shipments_delivery_point`: the two coordinates are both null or both set, only for `courier`, within latitude and longitude ranges. Shipments are never deleted.

The address is one text field; the coordinates feed the zone check ([Delivery zones](delivery-zones.md)). Each shipment has [`shipping_rates`](delivery-zones.md#frozen-rates), one of them selected. Courier shipments may hold a [delivery slot](delivery-slots.md#booking): `delivery_slot_id` (FK to `delivery_slots`, indexed), `slot_start`, `slot_end` (`timestamptz`, a copy of the slot window, so a later schedule change does not alter the order). CHECK `shipments_slot`: the three are all null or all set, only for `courier`, with `slot_start < slot_end`. Cancelling the shipment releases the slot. Recipient columns: [below](#recipient-and-card).

## Recipient and card

The recipient is often not the buyer. CHECK `shipments_recipient`: name and phone are both null or both set and not blank; the card message is null or not blank; `is_anonymous` is true only with a recipient. Migration [`0026_shipment-recipient.sql`](../../../apps/api/drizzle/0026_shipment-recipient.sql) has no backfill: existing shipments get null and `false`. Values are frozen at placement; there is no edit afterwards.

`is_anonymous` is an instruction to staff, the courier and future notifications not to reveal the sender to the recipient. Staff still see the contact. No recipient means the contact receives the order.

## States

A table of events like the [order machines](../orders/order-states.md#states), in [`shipment-state-machine.ts`](../../../apps/api/src/fulfillment/shipment-state-machine.ts). Each row lists the states it starts from, the state it leads to and the `methods` it is allowed for (the method guard).

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> ready: ready (pickup)
  pending --> shipped: ship (courier)
  ready --> delivered: deliver
  shipped --> delivered: deliver
  pending --> delivered: hand_over (pickup, counter sale)
  pending --> cancelled: cancel
  ready --> cancelled: cancel
  shipped --> returned: return
  delivered --> returned: return
```

| Event       | From                   | To          | Method    |
| ----------- | ---------------------- | ----------- | --------- |
| `ready`     | `pending`              | `ready`     | `pickup`  |
| `ship`      | `pending`              | `shipped`   | `courier` |
| `deliver`   | `ready`, `shipped`     | `delivered` | any       |
| `hand_over` | `pending`              | `delivered` | `pickup`  |
| `cancel`    | `pending`, `ready`     | `cancelled` | any       |
| `return`    | `shipped`, `delivered` | `returned`  | any       |

`cancelled` and `returned` are terminal; `delivered` only leads to `returned`. `return` is applied when every piece of the order is back ([Returns](../orders/returns.md#the-order)). `hand_over` is for a counter sale ([POS](../pos/quick-sale.md)): the goods leave with the customer at once, so a pickup shipment goes `pending` to `delivered` without `ready`.

## `ShipmentsService`

[`shipments.service.ts`](../../../apps/api/src/fulfillment/shipments.service.ts). Every method runs in the caller's transaction.

- `create(tx, { orderId, locationId, method, address, point, recipient, cardMessage, isAnonymous, rates })`: throws on `isAnonymous` without a `recipient`; inserts a `pending` shipment and one rate per available option in `rates`, the chosen method selected. Returns `{ shipment, rates, selectedRate }`.
- `apply(tx, orderId, event, actor)`: `actor` is the staff user id or `null`; locks the shipment row `FOR UPDATE`, asks the machine and updates the state and records the change (event, actor) in `state_changes`; `create` records `null → pending` ([State history](../orders/order-states.md#state-history)). Returns `{ applied, shipment }`. A refused event does not throw: the caller explains it.
- `forOrder(db, orderId)`: reads the order's shipment and its selected rate: `{ shipment, selectedRate }`.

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
| `sell`                      | `hand_over`    |
| `return`                    | `return`       |

`OrderTransitions.changeState` locks the order, checks the order machine, applies the shipment event in the same transaction, then writes `orders.state` and `orders.shipment_state` together. If the shipment refuses (wrong method), the order is not changed and the API answers `409`:

- `Cannot apply dispatch to a pickup order`
- `Cannot apply mark_ready to a courier order`

Unit tests check that every order event and the shipment machine agree ("order events moving the shipment" in `order-state-machine.spec.ts`).

## Placing

`POST /orders` requires `shipment` in the body ([`orders.contract.ts`](../../../apps/api/src/orders/orders.contract.ts), OpenAPI `ShipmentChoice`):

- `{ "method": "pickup" }`, or
- `{ "method": "courier", "address": "<1–500 characters, trimmed>", "latitude": <number>, "longitude": <number> }`.

Both methods also accept, all optional:

- `recipient`: `{ "name": "<1–200 characters, trimmed>", "phone": "<contact phone rules>" }` (OpenAPI `ShipmentRecipient`);
- `cardMessage`: 1–500 characters after trim, line breaks allowed;
- `isAnonymous`: boolean, default `false`.

`isAnonymous: true` without `recipient` is `400` (`isAnonymous needs a recipient`, a refine on `PlaceOrderRequest`). Anything else is `400`. `OrdersService.placeFromCart` computes the [shipping options](delivery-zones.md#options) in the checkout transaction. A chosen method that is not available is `409` with the refusal message (`This store does not deliver`, `The address is outside the store's delivery zones (N m away)`, `Delivery to this address needs a goods total of at least N (minor units)`); nothing is written and the cart is kept. Otherwise it inserts, in this order: the order, its items, the shipment with its rates (the cart's store, `pending`), then the adjustments. A courier cost above 0 adds a `shipping` adjustment labelled `Delivery` bound to the shipment ([details](delivery-zones.md#delivery-cost-in-the-order)); a cost of 0 adds none. Pickup without a point stores only the pickup rate. An idempotent retry returns the existing order with its own shipment, whatever the retry's body says.

## Views

| View                           | Shipment data                                                                                                                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest (`GET /orders/guest`)    | `shipmentState`, `shipment: { method, state, cost }`, **no address, no coordinates, no recipient, no card message, no anonymity flag**                                                                                                                                                   |
| Staff (`GET /orders/{number}`) | `shipment: { method, state, address, cost, latitude, longitude, distanceM, recipient, cardMessage, isAnonymous }`; address and point are `null` for pickup (and for courier shipments placed before FUL-02); `recipient` is `{ name, phone }` or `null`, `cardMessage` is text or `null` |
| Summaries (`GET /orders`)      | `shipmentState`                                                                                                                                                                                                                                                                          |

`cost` is the selected rate's frozen cost. Every adjustment, in both views, carries `shipmentId`. The guest view leaves out the address and the recipient data for the same reason as the contact: status links get forwarded.

## Migration backfill

[`0023_shipments.sql`](../../../apps/api/drizzle/0023_shipments.sql) gives each existing order one shipment:

- `in_delivery` orders become `courier` with the address `unknown (placed before FUL-01)`; all others `pickup`;
- the state follows the order state: `ready_for_pickup` to `ready`, `in_delivery` to `shipped`, `completed` to `delivered`, `cancelled` and `pickup_expired` to `cancelled`, the rest to `pending`;
- the shipment id reuses the order's UUIDv7 (PostgreSQL 17 has no `uuidv7()`), then `orders.shipment_state` is set from it.

[`0024_delivery-zones.sql`](../../../apps/api/drizzle/0024_delivery-zones.sql) gives every existing shipment one selected rate (its method, cost 0). The rate id reuses the shipment's UUIDv7, the same trick as above.

## Invariants

`pnpm db:verify` checks `orders_have_their_shipment`, `order_state_matches_shipment`, `shipments_have_their_selected_rate` and `order_shipping_matches_rate` ([Seed data](../platform/seed-data.md)). The seed creates no orders.
