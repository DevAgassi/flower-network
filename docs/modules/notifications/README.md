---
title: Notifications
module: notifications
kind: overview
audience: [developer]
---

# Notifications

How the system sends a message to a person. Other modules ask `Notifications.enqueue` inside their own transaction; the message is stored in `notifications` and delivered afterwards from the outbox over a channel that sits behind the `NotificationChannel` interface (ADR-5). Email over SMTP is the first channel; SMS and Viber become further channels.

Roadmap: NTF-01 ([#65](https://github.com/DevAgassi/flower-network/issues/65)) in [ROADMAP.md](../../../ROADMAP.md) · [Journal](journal.md) · [Guide: check email delivery](guides/owner.md) · Spec: [init.md §4.10, ADR-5](../../../init.md)

## Pieces

| Piece                                                        | Code                                                                                                                                                                                           |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NotificationChannel` interface, topic, token                | [`notification-channel.ts`](../../../apps/api/src/notifications/notification-channel.ts)                                                                                                       |
| `NotificationChannels` registry                              | [`notification-channels.ts`](../../../apps/api/src/notifications/notification-channels.ts)                                                                                                     |
| `EmailChannel` (SMTP, nodemailer)                            | [`email.channel.ts`](../../../apps/api/src/notifications/email.channel.ts)                                                                                                                     |
| Templates and catalogs                                       | [`notification-templates.ts`](../../../apps/api/src/notifications/notification-templates.ts), [`messages/`](../../../apps/api/src/notifications/messages)                                      |
| `NotificationRenderer`: subject, text, HTML                  | [`notification-renderer.ts`](../../../apps/api/src/notifications/notification-renderer.ts)                                                                                                     |
| `Notifications.enqueue`: the API for other modules           | [`notifications.service.ts`](../../../apps/api/src/notifications/notifications.service.ts)                                                                                                     |
| Table `notifications`, enum `notification_status`            | [`notifications.schema.ts`](../../../apps/api/src/notifications/notifications.schema.ts)                                                                                                       |
| `NotificationSender`: outbox consumer `notifications-sender` | [`notification-sender.service.ts`](../../../apps/api/src/notifications/notification-sender.service.ts)                                                                                         |
| `NotificationRetention`: daily cleanup                       | [`notification-retention.service.ts`](../../../apps/api/src/notifications/notification-retention.service.ts)                                                                                   |
| `POST /notifications/test`                                   | [`notifications.controller.ts`](../../../apps/api/src/notifications/notifications.controller.ts), [`notifications.contract.ts`](../../../apps/api/src/notifications/notifications.contract.ts) |

Tests: [`notifications.e2e-spec.ts`](../../../apps/api/test/notifications.e2e-spec.ts) and the unit specs next to the code.

## How it fits together

```mermaid
flowchart LR
  mod[other module] -->|enqueue tx, template, recipient, variables| svc[Notifications]
  svc -->|insert pending| db[(notifications)]
  svc -->|notifications.requested| ob[(outbox)]
  ob --> snd[NotificationSender]
  snd --> db
  snd --> rnd[NotificationRenderer]
  snd -->|send| ch[NotificationChannel<br/>email]
  ch --> smtp[SMTP server]
```

## Channels

`NotificationChannel` has a `name` (stored in `notifications.channel`) and `send(message)`. A channel throws `PermanentNotificationError` when retrying cannot help; any other error is retried.

`NOTIFICATION_CHANNELS` (comma list, [configuration](../platform/configuration.md)) picks the enabled channels. The default is `email`. The first is the default channel for new notifications; the others stay reachable by name so rows already queued on them are still delivered. An empty value or `none` turns notifications off: `enqueue` records nothing and returns `null`.

### Email

`EmailChannel` sends over SMTP with nodemailer. `SMTP_URL` is `smtp://` or `smtps://`, `MAIL_FROM` is the `From` header. Locally both default to Mailpit ([local infrastructure](../platform/local-infrastructure.md)), which catches every mail. In production both are required while `email` is enabled. Subjects have CR and LF removed, so a variable cannot inject a header.

## Templates

A template is defined in code ([`notification-templates.ts`](../../../apps/api/src/notifications/notification-templates.ts)): an id and a zod schema of its variables. Today there is one, `staff.test`, with `name`. The texts live in ICU catalogs [`messages/en.json`](../../../apps/api/src/notifications/messages/en.json) and [`messages/uk.json`](../../../apps/api/src/notifications/messages/uk.json): `<id>.subject`, `<id>.body` and a shared `layout.footer`. They are formatted with `use-intl/core`.

- **Locale fallback:** the requested locale (exact tag, then its language: `uk-UA` becomes `uk`), then the network default locale (settings, then `DEFAULT_LOCALE`), then `en`. A locale whose catalog lacks the template is skipped.
- **Output:** subject, a plain text part and an HTML part. The HTML uses one layout; every string variable is HTML-escaped there, the text part keeps variables as they are.
- Variables are validated when enqueued and again when rendered. Unknown templates or wrong variables throw `InvalidNotificationError`: a bug of the caller, never retried.

A new template: add it to `notificationTemplates`, add its keys to both catalogs.

## Enqueue

```ts
await db.transaction(async (tx) => {
  // ...the business change...
  await notifications.enqueue(tx, {
    template: 'staff.test',
    recipient: 'person@example.com',
    locale: 'uk',
    variables: { name: 'Anna' },
    orderId, // optional
    dedupeKey: `order:${orderId}:confirmed`, // optional
  });
});
```

- Runs in the caller's transaction: the message exists exactly when the business change does.
- Writes one row on the first enabled channel and one outbox message `notifications.requested`. It does not send anything.
- The recipient is validated as a single email address (no lists, no display names); at most 254 characters.
- `dedupeKey` makes the call idempotent (unique column): a second call with the same key records nothing, adds no outbox message and returns `null`.
- Returns the notification id, or `null` when notifications are off or the key was used.
- `orderId` is a foreign key with `ON DELETE CASCADE`: the rows go with the order.

## The `notifications` table

| Column                     | Meaning                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| `id`                       | UUIDv7                                                           |
| `channel`                  | channel name (`email`), at most 30 characters                    |
| `template`                 | template id                                                      |
| `locale`                   | BCP 47 tag asked for; the fallback applies at render time        |
| `recipient`                | address on the channel (personal data)                           |
| `variables`                | validated `jsonb`; the text is rendered at send time             |
| `status`                   | `pending`, `sent` or `failed`                                    |
| `attempts`                 | failed delivery attempts so far                                  |
| `last_error`               | last error, truncated to 500 characters; may contain the address |
| `dedupe_key`               | unique, optional                                                 |
| `order_id`                 | optional order, cascade delete                                   |
| `created_at`, `updated_at` | `timestamptz`                                                    |
| `sent_at`                  | set exactly when the status is `sent`                            |

CHECKs: `(sent_at IS NOT NULL) = (status = 'sent')`, `attempts >= 0`. Indexes: `(status, created_at)`, `order_id`; unique `dedupe_key`.

## Delivery

1. `enqueue` writes the row and the outbox message in one transaction.
2. The outbox relay hands the message to `NotificationSender` (consumer `notifications-sender`, permanent name). The sender claims the row with `FOR UPDATE SKIP LOCKED`, so two workers never send the same row at once. A row that is gone or no longer `pending` is a repeated message and is ignored. A `pending` row locked by another delivery (one the relay gave up on after its 10 s publish timeout, still waiting on SMTP) is retried later rather than ignored: if that delivery then fails, nothing else would send the row. SMTP timeouts are short for the same reason (connect 5 s, greeting 5 s, socket 8 s; query parameters in `SMTP_URL` override them).
3. It renders the text, calls the channel and records the outcome: `sent` with `sent_at`, or an error.

**Attempts.** At most 8, counted by the handler in `notifications.attempts` ([why](journal.md)). The outbox module gets a per-topic backoff from [`outbox.module.ts`](../../../apps/api/src/outbox/outbox.module.ts): for `notifications.requested` it starts at 30 s, doubles and is capped at 10 min (about 35 minutes in total, with jitter). Other topics keep the default backoff. The outbox's own attempt budget is larger, so the handler stops first.

**Errors.**

| Error                                                                             | Result                                        |
| --------------------------------------------------------------------------------- | --------------------------------------------- |
| SMTP 5xx, `EENVELOPE`, `EMESSAGE`, `PermanentNotificationError`, invalid template | `failed` at once, no retry                    |
| `EAUTH`, SMTP 530 and 535 (wrong credentials)                                     | transient: retried                            |
| Everything else (network, timeouts, 4xx)                                          | transient: retried; `failed` after 8 attempts |

Credentials errors are transient on purpose: wrong credentials after a deploy are fixed by an operator, and must not burn the whole queue into `failed`. A row whose channel is no longer enabled becomes `failed`.

**At least once.** If the mail was sent but marking the row `sent` fails, the retry sends it again. Exactly-once is impossible over SMTP (the server may accept a mail and the connection drop before the answer); a duplicate status email is harmless, a lost one is not.

**Metric.** `notifications_sent_total{channel,template,result}` with `result` one of `sent`, `retry`, `failed` ([observability](../platform/observability.md)).

## Retention

`NotificationRetention` deletes rows older than 180 days, daily at 03:00, in batches of 1000, only where the outbox relay runs. The recipient is personal data. `last_error` may contain the address, so it is kept only in the database and never written to logs.

## Endpoint

| Method and path            | Permission        | Result                                                 |
| -------------------------- | ----------------- | ------------------------------------------------------ |
| `POST /notifications/test` | `settings:manage` | `202` `{ queued }`; `400` for an invalid body or email |

Body `{ email? }`; the default is the signed-in user's email. It queues template `staff.test` in the user's locale (or `DEFAULT_LOCALE`). `queued` is `false` when notifications are off. The mail goes out through the outbox, so the `202` does not prove delivery: read the mailbox ([guide](guides/owner.md)).

## For NTF-02

Order and shipment status mails (NTF-02, [#66](https://github.com/DevAgassi/flower-network/issues/66)) are new templates plus calls to `enqueue` in the transaction of each transition. Use one `dedupeKey` per order event (for example `order:<id>:<event>`), so a repeated transition never sends twice. The customer's locale on the order is NTF-02's job.

## Not yet

- Order and shipment templates and triggers: NTF-02.
- SMS and Viber channels.
- A staff screen for the notification log, and customer opt-out.
