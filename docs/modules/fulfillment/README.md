---
title: Fulfillment
module: fulfillment
kind: overview
audience: [developer]
---

# Fulfillment

How an order reaches the customer: picked up at the store or taken by a courier. Each order has exactly one shipment (ADR-2), made at checkout from the cart's store. The shipment has its own state machine, driven only by order events.

Roadmap: FUL-01 ([#56](https://github.com/DevAgassi/flower-network/issues/56)), FUL-02 ([#57](https://github.com/DevAgassi/flower-network/issues/57)), FUL-03 ([#58](https://github.com/DevAgassi/flower-network/issues/58)) in [ROADMAP.md](../../../ROADMAP.md) · Decisions: [ADR-2](../../decisions/ADR-002-one-location-per-order.md), [ADR-8](../../decisions/ADR-008-delivery-zones.md)

## Data model

| Table               | Holds                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `shipments`         | one per order: method, state, address and point, slot, recipient and card                 |
| `delivery_zones`    | radius bands around a store with a cost and a minimum order total                         |
| `shipping_rates`    | the rate of each available method, computed at placement; the chosen one is `is_selected` |
| `delivery_schedule` | the weekly delivery windows of a store, with capacity                                     |
| `delivery_slots`    | one window on one date: booked count and optional capacity override                       |

Details: [Shipments](shipments.md#table), [Zones](delivery-zones.md), [Slots](delivery-slots.md).

## Pieces

| Piece                                                                                        | Code                                                                                             | Reference                                       |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Table `shipments`                                                                            | [`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)               | [Shipments](shipments.md#table)                 |
| Shipment state machine                                                                       | [`shipment-state-machine.ts`](../../../apps/api/src/fulfillment/shipment-state-machine.ts)       | [Shipments](shipments.md#states)                |
| `ShipmentsService`: create, apply an event, read one                                         | [`shipments.service.ts`](../../../apps/api/src/fulfillment/shipments.service.ts)                 | [Shipments](shipments.md#shipmentsservice)      |
| `FulfillmentModule`                                                                          | [`fulfillment.module.ts`](../../../apps/api/src/fulfillment/fulfillment.module.ts)               | [Shipments](shipments.md#shipmentsservice)      |
| Table `delivery_zones` (radius bands, ADR-8)                                                 | [`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)               | [Zones](delivery-zones.md#zones-adr-8)          |
| Table `shipping_rates` (frozen rates)                                                        | [`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)               | [Zones](delivery-zones.md#frozen-rates)         |
| Shipping options: distance, zone match, reasons                                              | [`shipping-options.ts`](../../../apps/api/src/fulfillment/shipping-options.ts)                   | [Zones](delivery-zones.md#options)              |
| `DeliveryZonesService`: list, replace, options                                               | [`delivery-zones.service.ts`](../../../apps/api/src/fulfillment/delivery-zones.service.ts)       | [Zones](delivery-zones.md#deliveryzonesservice) |
| Endpoints `/locations/{id}/delivery-zones`                                                   | [`delivery-zones.controller.ts`](../../../apps/api/src/fulfillment/delivery-zones.controller.ts) | [Zones](delivery-zones.md#endpoints)            |
| Tables `delivery_schedule`, `delivery_slots`                                                 | [`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)               | [Slots](delivery-slots.md#schedule-and-slots)   |
| Slot calculator: windows, lead time, horizon                                                 | [`delivery-slots.ts`](../../../apps/api/src/fulfillment/delivery-slots.ts)                       | [Slots](delivery-slots.md#calculator)           |
| `DeliverySlotsService`: schedule, book, release                                              | [`delivery-slots.service.ts`](../../../apps/api/src/fulfillment/delivery-slots.service.ts)       | [Slots](delivery-slots.md#deliveryslotsservice) |
| Endpoints `/locations/{id}/delivery-schedule`, `/delivery-slots`, `GET /cart/delivery-slots` | [`delivery-slots.controller.ts`](../../../apps/api/src/fulfillment/delivery-slots.controller.ts) | [Slots](delivery-slots.md#endpoints)            |
| Address search: suggestions while typing, the address of a pin                               | [`geocoding/`](../../../apps/api/src/geocoding/geocoding.service.ts)                             | [Address search](address-search.md)             |

Guides for staff: [Set up delivery zones](guides/delivery-zones.md), [Set up delivery slots](guides/delivery-slots.md).

Tests: [`shipping-options.spec.ts`](../../../apps/api/src/fulfillment/shipping-options.spec.ts), [`delivery-slots.spec.ts`](../../../apps/api/src/fulfillment/delivery-slots.spec.ts), [`delivery.e2e-spec.ts`](../../../apps/api/test/delivery.e2e-spec.ts), [`delivery-slots.e2e-spec.ts`](../../../apps/api/test/delivery-slots.e2e-spec.ts), [`shipment-state-machine.spec.ts`](../../../apps/api/src/fulfillment/shipment-state-machine.spec.ts), the "order events moving the shipment" cases in [`order-state-machine.spec.ts`](../../../apps/api/src/orders/order-state-machine.spec.ts), [`orders.e2e-spec.ts`](../../../apps/api/test/orders.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  staff[staff] -- order event --> ctl[OrdersController]
  ctl --> tr[OrderTransitions]
  tr -- apply shipment event, same tx --> sh[ShipmentsService]
  tr --> o[(orders.state,<br/>orders.shipment_state)]
  sh --> s[(shipments)]
  place[OrdersService.placeFromCart] -- create + rates, same tx --> sh
  place -- options, same tx --> dz[DeliveryZonesService]
  place -- book slot, same tx --> ds[DeliverySlotsService]
  sh -- release on cancel, same tx --> ds
  ds --> sl[(delivery_schedule,<br/>delivery_slots)]
  cart2[CartController<br/>GET /cart/delivery-slots] --> ds
  cart[CartController<br/>GET /cart/shipping-rates] -- preview --> dz
  dz --> z[(delivery_zones)]
  sh --> r[(shipping_rates)]
```

The dependency points one way: `OrdersModule` imports `FulfillmentModule`, never the reverse. That is why there is no shipment endpoint: staff act on order events, and the order moves its shipment. `CartModule` and `OrdersModule` both import `FulfillmentModule`; the cart preview and the placement ask `DeliveryZonesService` for the options, so both use the same rules. Slots follow the same pattern: `DeliverySlotsService` books in the checkout transaction and `ShipmentsService.apply` releases the place when a shipment is cancelled.

## Rules

- One shipment per order, never deleted; it is created in the checkout transaction, right after the order.
- A shipment changes state only through `ShipmentsService.apply`, called by `OrderTransitions` in the order's transaction.
- `orders.shipment_state` is the order-level summary of its shipments and always mirrors the shipment (one shipment today).
- Courier shipments need a delivery address; pickup shipments have none.
- Pickup is always available and free. A courier is offered only by a store with delivery zones, for an address inside one of them and a goods total at or above that zone's minimum ([Zones](delivery-zones.md#options)).
- A shipment stores one rate per available method; the chosen one is `is_selected` and never changes with the zones.
- A delivery cost above 0 becomes a `shipping` adjustment of the order, bound to the shipment.
- A store with a delivery schedule takes courier orders only into a slot (at least 60 minutes ahead, within 14 days, not full); a store without one delivers without a time. A cancelled shipment gives its place back ([Slots](delivery-slots.md#booking)).

## Not yet

- Polygon zones and road distance (would need PostGIS); free-delivery promotions.
- Changing the method or address after placement.
- Staff and courier screens, card printing, notifications that honour `isAnonymous`, editing after placement.
- Pickup time slots: ORD-03. Configurable lead time and horizon (now constants), one-off extra windows for a single date.
- Courier role permissions and a courier app; outbox events (NTF-02).

See also: [Journal](journal.md), [Orders](../orders/README.md).
