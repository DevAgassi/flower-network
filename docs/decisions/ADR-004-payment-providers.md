---
title: 'ADR-4: Payment providers side by side'
module: architecture
kind: reference
audience: [developer]
---

# ADR-4: Payment providers side by side

- **Status:** accepted
- **Date:** 2026-12-04
- **Feature:** PAY-02 ([#64](https://github.com/DevAgassi/flower-network/issues/64), [PR #166](https://github.com/DevAgassi/flower-network/pull/166))

## Context

Which payment provider to use was open until Stage 3. Choosing one would tie the code to it, and a business may need several (for example one for cards and one for a local bank).

## Decision

1. Providers sit behind the `PaymentProvider` interface, and several run side by side. A registry is configured by `PAYMENT_PROVIDERS` (a comma-separated list; the first is the default). Today: `fake` (development and tests, forbidden in production) and `liqpay`.
2. LiqPay is first (PAY-02, Checkout API v3, the payment link is signed locally).
3. Webhooks are idempotent: `POST /payments/webhooks/{provider}` writes to the `payment_events` journal, unique by `(provider, event_key)`, checking amount and currency. A cron reconciliation (`PaymentReconciliation`) settles attempts that are stuck.
4. monobank (PAY-04) and WayForPay (PAY-05) are planned as new implementations of the same interface.

## Consequences

A new provider is an adapter plus a registry entry, with no change to orders. Details: [Payments](../modules/payments/payments.md).
