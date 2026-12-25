---
title: Delivery zones and shipping rates
module: fulfillment
kind: reference
audience: [developer]
---

# Delivery zones and shipping rates

Where a store delivers, what it costs, and how the price is frozen in the order. Overview: [Fulfillment module](README.md).

## Zones (ADR-8)

A delivery zone is a **radius band around the store**; stores already have coordinates ([Locations](../locations/locations.md)). Radius was chosen over polygons: no PostGIS, no map editor, and a city network needs nothing finer.

Table `delivery_zones` ([`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts)):

| Column                     | Meaning                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| `location_id`              | the store (FK)                                                   |
| `radius_m`                 | radius in meters, 1..100000; unique per store                    |
| `cost`                     | delivery cost, `bigint` minor units of the network currency, ≥ 0 |
| `min_order_total`          | goods total needed for this zone, `bigint` ≥ 0, default 0        |
| `created_at`, `updated_at` | `timestamptz`                                                    |

- A store has 0..20 zones (`MAX_DELIVERY_ZONES`); unique `(location_id, radius_m)`; CHECKs on the ranges.
- **A store without zones does not deliver**: the courier method is not offered. Pickup is always available and free.
- Warehouses have no zones (`409`).

## Distance and matching

Pure functions in [`shipping-options.ts`](../../../apps/api/src/fulfillment/shipping-options.ts), tested in [`shipping-options.spec.ts`](../../../apps/api/src/fulfillment/shipping-options.spec.ts):

- `distanceMeters(a, b)`: straight-line haversine distance, mean Earth radius 6 371 008.8 m, rounded to whole meters. Road distance stays out.
- `matchZone(zones, distance)`: the address belongs to the **smallest zone whose radius covers it**.
- `courierOption`, `shippingOptions`, `courierRefusalMessage`: build the options below and the `409` text.

## Options

`shippingOptions` returns the pickup option first, then the courier option (contract `ShippingOption` in [`fulfillment.contract.ts`](../../../apps/api/src/fulfillment/fulfillment.contract.ts)): `method`, `available`, `cost` (`null` when unavailable), `reason`, `distanceM`, `minOrderTotal`.

The goods total is `item_total + adjustment_total`: lines after discounts, without delivery.

| Courier `reason`   | When                                                          | Also returned   |
| ------------------ | ------------------------------------------------------------- | --------------- |
| `no_delivery`      | the store has no zones, or has no coordinates                 | none            |
| `address_required` | no delivery point was given                                   | none            |
| `out_of_zone`      | the point is farther than the largest radius                  | `distanceM`     |
| `below_minimum`    | the goods total is below the matched zone's `min_order_total` | `minOrderTotal` |

When available, `cost` is the matched zone's cost and `distanceM` the distance. Pickup: available, cost 0.

## `DeliveryZonesService`

[`delivery-zones.service.ts`](../../../apps/api/src/fulfillment/delivery-zones.service.ts):

- `list(locationId)`: zones sorted by radius; `404` for an unknown location.
- `replace(locationId, zones)`: replaces the whole set in one transaction under `pg_advisory_xact_lock` per store, so two saves do not interleave; `404` unknown, `409` warehouse.
- `options(db, { locationId, point?, goodsTotal })`: reads the zones and the store's point in the caller's transaction and returns the options. The cart preview and order placement both call it.

`LocationsService.geo(id, db?)` gives it `{ kind, point } | null`. `FulfillmentModule` imports `LocationsModule` and exports the service.

## Endpoints

[`delivery-zones.controller.ts`](../../../apps/api/src/fulfillment/delivery-zones.controller.ts).

| Method | Path                             | Access             | What                                                                                           |
| ------ | -------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------- |
| `GET`  | `/locations/{id}/delivery-zones` | any staff session  | `{ locationId, zones }`, sorted by radius; `404` unknown location                              |
| `PUT`  | `/locations/{id}/delivery-zones` | `locations:manage` | body `{ zones: [{ radiusM, cost, minOrderTotal? }] }` replaces the set; returns the same shape |

`PUT`: radii must be unique and the list at most 20 (`400`); `404` unknown location; `409` warehouse. An empty list removes the delivery.

For customers:

- the preview for a cart is [`GET /cart/shipping-rates`](../cart/cart.md#shipping-rate-preview);
- the price list is `GET /storefront/delivery-zones?locale=` (public, CNT-03, [`storefront-delivery.controller.ts`](../../../apps/api/src/fulfillment/storefront-delivery.controller.ts)): the active stores that have zones, each with its zones by radius. The `delivery` block of a [content page](../content/README.md#blocks) shows it.

## Frozen rates

Table `shipping_rates`, filled when the order is placed:

| Column                        | Meaning                                              |
| ----------------------------- | ---------------------------------------------------- |
| `shipment_id`                 | the shipment (FK)                                    |
| `method`                      | `pickup` or `courier`                                |
| `cost`                        | cost in minor units at that moment                   |
| `is_selected`                 | the method the customer chose                        |
| `zone_radius_m`, `distance_m` | matched zone radius and distance; courier rates only |
| `created_at`                  | `timestamptz`                                        |

- One rate per **available** option; unique `(shipment_id, method)`; the partial unique index `shipping_rates_one_selected` allows one selected rate per shipment.
- CHECK `shipping_rates_zone`: `zone_radius_m` and `distance_m` are both null or both set, only for `courier`, and `distance_m ≤ zone_radius_m`.
- **No foreign key to `delivery_zones`**: the radius is copied, so staff can replace zones freely and placed orders keep their price.

## Delivery cost in the order

`OrdersService.placeFromCart` computes the options inside the checkout transaction, from the cart's goods total. If the chosen method is unavailable the order is not placed (`409`, nothing written, cart kept). Messages:

- `This store does not deliver`
- `The address is outside the store's delivery zones (N m away)`
- `Delivery to this address needs a goods total of at least N (minor units)`

When the selected cost is above 0, a `shipping` adjustment labelled `Delivery` is added through `PriceCalculator.calculate`, so `shipment_total` and `total` include it. The adjustment row has `shipment_id` and `source_id` = the selected rate id. A cost of 0 adds no adjustment; the selected rate still records it. Details: [Shipments](shipments.md#placing), [Orders](../orders/orders.md#tables).

## Money source

`DeliveryZonesService` registers the money source `fulfillment` in `MoneySourceRegistry`: the network currency locks once any zone has a cost or minimum above 0, or any rate has a cost above 0.

## Invariants

`pnpm db:verify` checks `shipments_have_their_selected_rate` and `order_shipping_matches_rate` ([Seed data](../platform/seed-data.md#invariants-pnpm-dbverify)). The seed gives every store three zones.

Tests: [`delivery.e2e-spec.ts`](../../../apps/api/test/delivery.e2e-spec.ts).
