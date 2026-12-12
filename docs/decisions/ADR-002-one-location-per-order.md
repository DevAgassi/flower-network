---
title: 'ADR-2: One shipment location per order'
module: architecture
kind: reference
audience: [developer]
---

# ADR-2: One shipment location per order

- **Status:** accepted
- **Date:** 2026-11-30
- **Feature:** FUL-01 (shipments, [PR #159](https://github.com/DevAgassi/flower-network/pull/159))

## Context

An order can be fulfilled from one location, or split into several shipments from different locations. Splitting needs partial states, per-shipment payments of delivery and a way to explain it to the customer. The question was open until the shipments were built (needed before Stage 3).

## Decision

One order is one shipment from one location (the default of the open decision). `shipments.order_id` is unique, and the order's `shipment_state` equals the state of that single shipment. The model keeps `shipments` as a separate table (as in Spree), so splitting an order later is possible without a rewrite: `shipment_state` is a summary and could gain values such as `partial`.

## Consequences

- The cart is checked against one selected location; an order never mixes stock of several locations.
- Delivery cost is one `shipping` adjustment on the one shipment.
- Splitting an order into several shipments needs a new ADR that supersedes this one.

Details: [Shipments](../modules/fulfillment/shipments.md), [Order states](../modules/orders/order-states.md).
