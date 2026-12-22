---
title: 'ADR-3: Guest orders and optional customer accounts'
module: architecture
kind: reference
audience: [developer]
---

# ADR-3: Guest orders and optional customer accounts

- **Status:** accepted
- **Date:** 2026-12-04
- **Feature:** IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67), [PR #187](https://github.com/DevAgassi/flower-network/pull/187))

## Context

A customer either must register to order, or can order as a guest. Forced registration costs conversions; a guest order must still be reachable by its owner later.

## Decision

1. Ordering without registration stays. The account is optional and passwordless: sign-in is a one-time link sent by email, and the first sign-in creates the account.
2. A link, not a short code. A code can be guessed, so it needs an attempt limit per email, and a limit that anyone can exhaust lets strangers lock the mailbox owner out. A 256-bit token cannot be guessed, so there is no attempt limit and earlier links stay valid.
3. Signing in by phone needs a confirmed number, that is an SMS channel ([ADR-5](ADR-005-notification-channels.md)), so it is a later step.
4. The customer session is a separate Redis namespace; the token travels in the `X-Customer-Token` header, never in `Authorization`.
5. An order token without a valid account gives a guest order. `GET /orders/mine` also lists guest orders with the confirmed email.

## Consequences

Customers are not a staff role: they have their own sign-in flow and tables. Details: [Customers](../modules/customers/README.md). The later step of point 3 is [ADR-16](ADR-016-phone-sign-in.md).
