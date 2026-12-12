---
title: 'ADR-5: Notification channels'
module: architecture
kind: reference
audience: [developer]
---

# ADR-5: Notification channels

- **Status:** accepted
- **Date:** 2026-12-04
- **Feature:** NTF-01 ([#65](https://github.com/DevAgassi/flower-network/issues/65), [PR #172](https://github.com/DevAgassi/flower-network/pull/172))

## Context

Customers must be told about their order. The channel (SMS, Viber or email) was open until Stage 3. The default was email plus an interface.

## Decision

1. Email through SMTP (nodemailer) is the first channel, behind the `NotificationChannel` interface. SMS and Viber arrive later as new implementations.
2. `NOTIFICATION_CHANNELS` turns channels on (default `email`; an empty value turns notifications off).
3. Modules call `Notifications.enqueue(tx, …)` in their own transaction: the `notifications` row and the outbox message appear together with the change.
4. Templates are defined in code; the texts live in ICU catalogs (`en`, `uk`) with the fallback order requested language, network language, `en`.
5. Delivery is at least once: up to 8 attempts with a delay from 30 s to 10 min. 5xx answers are final, authentication errors are temporary. Rows are deleted after 180 days.

## Consequences

Phone sign-in of customers ([ADR-3](ADR-003-guest-orders-and-customer-accounts.md)) waits for an SMS channel. Details: [Notifications](../modules/notifications/README.md).
