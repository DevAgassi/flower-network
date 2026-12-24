---
title: Availability
module: inventory
kind: reference
audience: [developer]
---

# Availability

Issue: [#51](https://github.com/DevAgassi/flower-network/issues/51). How many pieces of a variant a store can sell now. One function for other modules (`AvailabilityService`) and one public route for the storefront (`GET /availability`). Nothing is stored: the number is computed from `location_stocks` on every call.

## Rules

Pure computation in [`availability.ts`](../../../apps/api/src/inventory/availability.ts) (`computeAvailability`, `shelfQty`):

- `kit_type` `none` and `stocked`: `max(0, physical_qty - reserved_qty)`.
- `made_to_order` kit: the minimum over its components of `floor(available(component) / qty)`. A kit without components gives `0`. The kit's own stock row is ignored, even if it holds leftovers from the time it was `stocked`.
- Unknown variant id: `0`.
- Nested kits cannot exist ([composition](../catalog/composition.md)), so a component is always a plain shelf quantity.
- Stock in transit is never counted: it is in no location ([transfers](transfers.md)).

## AvailabilityService

`available(variantIds, locationIds, db?)` returns `Map<variantId, Map<locationId, qty>>`; every requested pair is present. It runs one query on `location_stocks` (existing indexes, no migration). `db` lets a caller read inside its own transaction. `InventoryModule` exports the service (the cart re-check, order reservations and the storefront use it).

`availableVariantIds(locationId, db?)` (STF-02) returns every variant of one location with availability > 0, for the storefront's store filter. It reads the location's rows with `physical_qty - reserved_qty > 0` in one query, asks `CatalogService.madeToOrderKitsUsing(componentIds, db?)` for the `made_to_order` kits that use any of those variants as a component (no liveness filter: the caller applies visibility), loads the recipes with `kitRecipes`, and hands all of it to the pure `selectAvailableVariantIds` in [`availability.ts`](../../../apps/api/src/inventory/availability.ts):

- shelf variants (`none`, `stocked`) count by their own row (`shelfQty > 0`);
- a `made_to_order` kit's own row is ignored; kits come only from the `kitIds` argument and are counted with `computeAvailability` (components cover at least one piece);
- rows with an unknown variant or no recipe entry are skipped.

`availableVariantIdsByLocation(locationIds, db?)` (STF-09) is the same for several locations with the same number of queries, for the filters of the storefront; `availableVariantIds` calls it.

## GET /availability

Public (`@Public()`). Code: [`availability.controller.ts`](../../../apps/api/src/inventory/availability.controller.ts), [`availability.contract.ts`](../../../apps/api/src/inventory/availability.contract.ts).

Query:

- `variantIds`: comma-separated uuids, 1 to 50; case-insensitive, duplicates are collapsed.
- `locationId`: optional uuid, only this store.

Response `Availability` `{ items: AvailabilityItem[] }`; an item is `{ variantId, locations: AvailabilityLocation[] }`, a location `{ locationId, availableQty }`.

- Only storefront-visible variants are answered (`CatalogService.storefrontVisible`: a sellable variant of a live product with status `active`). Others are silently omitted, so the route does not reveal drafts.
- Only active stores (`LocationsService.activeStoreIds`: kind `store`, status `active`). Warehouses and archived locations never appear.
- `locations` lists only stores with `availableQty > 0`, ordered by `locationId`. Items follow the request order.

| Status | When                                                                    |
| ------ | ----------------------------------------------------------------------- |
| `200`  | Answer, possibly with empty `items` or `locations`                      |
| `400`  | Missing, empty or more than 50 ids; an id or `locationId` is not a uuid |
| `404`  | `locationId` is not an active store (checked before catalog visibility) |

## Decisions

- Exact quantities are public: the storefront shows "3 left" and the cart needs the number.
- No `inventory.stock_changed` event: there is no consumer. STF-02 chose a pull (`availableVariantIds` per request, no projection); the first consumer (storefront cache invalidation, or a projection once one store holds tens of thousands of in-stock variants) adds it.
- No cache. Rate limit: the `read` group, 600 per minute per address ([Rate limits](../platform/rate-limits.md)).

## Not done yet

- Reservations at checkout are done (ORD-03, [Reservations](reservations.md)): they change `reserved_qty`, availability subtracts it.
- Cache and the stock-changed event, see above.
- The storefront store filter ([Storefront](../storefront/README.md#api)) uses `availableVariantIds`.
