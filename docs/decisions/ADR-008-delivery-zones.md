---
title: 'ADR-8: Delivery zones as radius bands'
module: architecture
kind: reference
audience: [developer]
---

# ADR-8: Delivery zones as radius bands

- **Status:** accepted
- **Date:** 2026-11-30
- **Feature:** FUL-02 ([#57](https://github.com/DevAgassi/flower-network/issues/57), [PR #160](https://github.com/DevAgassi/flower-network/pull/160))

## Context

Delivery inside a city can be priced by polygons drawn on a map or by distance from the location. Spree's zones by country and region do not fit. The default was a radius.

## Decision

1. A delivery zone is a radius band around a location (locations already have coordinates).
2. Each location has 0 to 20 zones with a unique radius, a cost and a minimum order total. An address belongs to the smallest zone that covers it.
3. Distance is a straight line (haversine), with no roads and no polygons; those need PostGIS.
4. A location without zones does not deliver. Pickup is always available and free.
5. Rates are frozen in `shipping_rates` at checkout, so changing zones does not change placed orders.

## Consequences

Simple to set up and explain; roads and polygons are not supported until a new ADR replaces this one. Details: [Delivery zones and rates](../modules/fulfillment/delivery-zones.md).
