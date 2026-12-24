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

1. Providers sit behind the `PaymentProvider` interface, and several run side by side. A registry is configured by `PAYMENT_PROVIDERS` (a comma-separated list; the first is the default). Today: `fake` (development and tests, forbidden in production), `liqpay`, `monobank` and `wayforpay`.
2. LiqPay is first (PAY-02, Checkout API v3, the payment link is signed locally).
3. Webhooks are idempotent: `POST /payments/webhooks/{provider}` writes to the `payment_events` journal, unique by `(provider, event_key)`, checking amount and currency. A cron reconciliation (`PaymentReconciliation`) settles attempts that are stuck.
4. monobank is second (PAY-04, Plata by mono). It added two things to the interface: a webhook check over the raw body that may be asynchronous (the bank's public key), and an optional status of one refund, used to settle refunds without an answer.
5. WayForPay is third (PAY-05). It added two more optional things: the answer a provider expects to its webhook, and the sum of a payment's refunds, used to settle refunds when the provider does not report them one by one.

## Consequences

A new provider is an adapter plus a registry entry, with no change to orders. Details: [Payments](../modules/payments/payments.md).
