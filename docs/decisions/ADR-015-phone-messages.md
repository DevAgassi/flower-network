---
title: 'ADR-15: Phone messages through TurboSMS'
module: architecture
kind: reference
audience: [developer]
---

# ADR-15: Phone messages through TurboSMS

- **Status:** accepted
- **Date:** 2026-12-22
- **Feature:** NTF-03 ([#182](https://github.com/DevAgassi/flower-network/issues/182))

## Context

[ADR-5](ADR-005-notification-channels.md) put email behind `NotificationChannel` and left SMS and Viber for later. Every online order has a phone, the email is optional, so customers without one heard nothing. A phone message costs money and rings at night, an email does neither.

## Decision

1. Two channels, `sms` and `viber`. `viber` tries Viber first and falls back to SMS.
2. The provider is TurboSMS, behind the `PhoneGateway` interface. One request carries the Viber message and its SMS, so the fallback needs no delivery webhooks. Its `sequence_id` makes a repeated request safe.
3. Callers pass the contacts of the person. A message goes over **one** channel: the first in `NOTIFICATION_CHANNELS` that can reach them.
4. A phone hears about an order only after it is paid or a member of staff has acted on it. A checkout takes any number, so an automatic message would let a script write to strangers at our cost.
5. Messages that can wait are held from 21:00 to 08:00 network time.
6. A phone text never contains what a visitor typed.

## Consequences

- An order paid in the store and placed without an email gets its first message when it is ready or on its way; the confirmation is on the screen only.
- The owner needs a TurboSMS contract and registered sender names. Transactional Viber texts must match templates registered with TurboSMS.
- Phone sign-in ([ADR-3](ADR-003-guest-orders-and-customer-accounts.md)) can be built on the same channels: [ADR-16](ADR-016-phone-sign-in.md).

Details: [Notifications](../modules/notifications/README.md#phone).
