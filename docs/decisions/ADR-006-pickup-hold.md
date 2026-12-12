---
title: 'ADR-6: Pickup hold per location'
module: architecture
kind: reference
audience: [developer]
---

# ADR-6: Pickup hold per location

- **Status:** accepted
- **Date:** 2026-12-03
- **Feature:** ORD-03 ([#62](https://github.com/DevAgassi/flower-network/issues/62), [PR #164](https://github.com/DevAgassi/flower-network/pull/164))

## Context

An order paid on pickup reserves stock until the customer comes. How long the reservation holds had to be decided before Stage 3.

## Decision

1. The hold is a setting of the location: `locations.pickup_hold_hours` (default 24, range 1 to 168), counted from the `mark_ready` event.
2. Expired orders are cleared by a cron sweep (every minute) over the deadline `orders.pickup_expires_at` stored in the database, not by delayed BullMQ jobs. BullMQ is not used yet.
3. The online-payment window (15 minutes) is handled the same way (PAY-01): `orders.payment_expires_at` and the `PaymentExpiry` sweep.

## Consequences

The deadline lives in PostgreSQL, so a restart loses nothing. Details: [Reservations](../modules/inventory/reservations.md), [Order states](../modules/orders/order-states.md).
