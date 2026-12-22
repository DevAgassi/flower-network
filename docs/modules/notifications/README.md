---
title: Notifications
module: notifications
kind: overview
audience: [developer]
---

# Notifications

How the system sends a message to a person. Other modules ask `Notifications.enqueue` inside their own transaction; the message is stored in `notifications` and delivered afterwards from the outbox over a channel that sits behind the `NotificationChannel` interface (ADR-5). The channels are email over SMTP, SMS, and Viber with an SMS fallback.

Roadmap: NTF-01 ([#65](https://github.com/DevAgassi/flower-network/issues/65)), NTF-02 ([#66](https://github.com/DevAgassi/flower-network/issues/66)), NTF-03 ([#182](https://github.com/DevAgassi/flower-network/issues/182)) in [ROADMAP.md](../../../ROADMAP.md) · [Journal](journal.md) · [Guide: check message delivery](guides/owner.md) · Decisions: [ADR-5](../../decisions/ADR-005-notification-channels.md), [ADR-15](../../decisions/ADR-015-phone-messages.md)

## Pieces

| Piece                                                        | Code                                                                                                                                                                                                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NotificationChannel` interface, topic, token                | [`notification-channel.ts`](../../../apps/api/src/notifications/notification-channel.ts)                                                                                                                                                           |
| `NotificationChannels` registry                              | [`notification-channels.ts`](../../../apps/api/src/notifications/notification-channels.ts)                                                                                                                                                         |
| `EmailChannel` (SMTP, nodemailer)                            | [`email.channel.ts`](../../../apps/api/src/notifications/email.channel.ts)                                                                                                                                                                         |
| `PhoneChannel` (`sms`, `viber`)                              | [`phone.channel.ts`](../../../apps/api/src/notifications/phone.channel.ts)                                                                                                                                                                         |
| `PhoneGateway`: TurboSMS, fake                               | [`phone-gateway.ts`](../../../apps/api/src/notifications/phone-gateway.ts), [`turbosms.gateway.ts`](../../../apps/api/src/notifications/turbosms.gateway.ts), [`fake-phone.gateway.ts`](../../../apps/api/src/notifications/fake-phone.gateway.ts) |
| Phone numbers, quiet hours                                   | [`phone-number.ts`](../../../apps/api/src/notifications/phone-number.ts), [`quiet-hours.ts`](../../../apps/api/src/notifications/quiet-hours.ts)                                                                                                   |
| Templates and catalogs                                       | [`notification-templates.ts`](../../../apps/api/src/notifications/notification-templates.ts), [`messages/`](../../../apps/api/src/notifications/messages)                                                                                          |
| `NotificationRenderer`: subject, text, HTML                  | [`notification-renderer.ts`](../../../apps/api/src/notifications/notification-renderer.ts)                                                                                                                                                         |
| `Notifications.enqueue`: the API for other modules           | [`notifications.service.ts`](../../../apps/api/src/notifications/notifications.service.ts)                                                                                                                                                         |
| Table `notifications`, enum `notification_status`            | [`notifications.schema.ts`](../../../apps/api/src/notifications/notifications.schema.ts)                                                                                                                                                           |
| `NotificationSender`: outbox consumer `notifications-sender` | [`notification-sender.service.ts`](../../../apps/api/src/notifications/notification-sender.service.ts)                                                                                                                                             |
| `NotificationRetention`: daily cleanup                       | [`notification-retention.service.ts`](../../../apps/api/src/notifications/notification-retention.service.ts)                                                                                                                                       |
| `POST /notifications/test`                                   | [`notifications.controller.ts`](../../../apps/api/src/notifications/notifications.controller.ts), [`notifications.contract.ts`](../../../apps/api/src/notifications/notifications.contract.ts)                                                     |

Tests: [`notifications.e2e-spec.ts`](../../../apps/api/test/notifications.e2e-spec.ts) and the unit specs next to the code.

## How it fits together

```mermaid
flowchart LR
  mod[other module] -->|enqueue tx, template, contacts, variables| svc[Notifications]
  svc -->|insert pending| db[(notifications)]
  svc -->|notifications.requested| ob[(outbox)]
  ob --> snd[NotificationSender]
  snd --> db
  snd --> rnd[NotificationRenderer]
  snd -->|send| ch[NotificationChannel]
  ch -->|email| smtp[SMTP server]
  ch -->|sms, viber| gw[PhoneGateway]
  gw --> ts[TurboSMS]
```

## Channels

`NotificationChannel` has a `name` (stored in `notifications.channel`), the kind of `address` it needs (`email` or `phone`) and `send(message)`. A channel throws `PermanentNotificationError` when retrying cannot help; any other error is retried.

`NOTIFICATION_CHANNELS` (comma list, [configuration](../platform/configuration.md)) picks the enabled channels: `email`, `sms`, `viber`. The default is `email`. An empty value or `none` turns notifications off: `enqueue` records nothing and returns `null`.

A message goes over **one** channel: the first in the list that can reach the person, which means that the contact has a usable address for it and the template has a text for it.

| `NOTIFICATION_CHANNELS` | Who gets what                                                                  |
| ----------------------- | ------------------------------------------------------------------------------ |
| `email`                 | email only; an order without an email gets nothing                             |
| `email,viber`           | email when there is one, else Viber or SMS: the cheap setup, **recommended**   |
| `viber,email`           | the phone first; email for templates or numbers the phone channels cannot take |

A queued row is delivered by the channel stored in it. Before you remove a channel from the list, let its queue drain: a row whose channel is not enabled becomes `failed`.

### Email

`EmailChannel` sends over SMTP with nodemailer. `SMTP_URL` is `smtp://` or `smtps://`, `MAIL_FROM` is the `From` header. Locally both default to Mailpit ([local infrastructure](../platform/local-infrastructure.md)), which catches every mail. In production both are required while `email` is enabled. Subjects have CR and LF removed, so a variable cannot inject a header.

### Phone

`sms` sends an SMS. `viber` sends a Viber message and, when it was not delivered within 2 minutes, an SMS with the same text. Both use `PhoneGateway`, chosen by `SMS_PROVIDER`:

- `turbosms`: the [TurboSMS HTTP API](https://turbosms.ua/ua/api.html). It needs `TURBOSMS_TOKEN` and the registered sender names. `TURBOSMS_VIBER_TRANSACTIONAL=true` marks Viber messages as transactional; in Ukraine their texts must first be registered with TurboSMS as templates, else it refuses them (code 416, no SMS either).
- `fake` (the default outside production, refused in production): the message becomes an email to `<digits>@phone.invalid`, so Mailpit shows it.

**Numbers.** Phones are stored as typed. `toMobileNumber` reads them with `libphonenumber-js` in the country of the network settings and gives E.164 (`067 123-45-67` is `+380671234567`). A landline or an unreadable number is not an error: the next channel is tried.

**Never twice.** A request to TurboSMS has a `sequence_id`, `<notification id>:<n>`. TurboSMS keeps its result for 30 days and does not run the same id again, so a request whose answer was lost is repeated with the same id and reads the stored result. The stored result may be a refusal (no money on the balance); it would be repeated for 30 days, so the gateway moves on to the next `n`. Every delivery walks from `n = 0`, which also finds a success whose answer was lost.

**Whom we may write to.** A checkout takes any number. The system therefore writes to the phone of an order only after it is paid or a member of staff has acted on it: no phone message for the automatic confirmation of an order paid in the store, nor for the automatic cancellation of an unpaid one. Emails are not affected.

The sign-in link is the exception: a visitor asks for it, to any number of the network's country. It is protected by a captcha, limits per number, address and hour ([Customers](../customers/README.md#limits)), and its text has nothing the visitor typed.

**Quiet hours.** From 21:00 to 08:00 network time a phone message that can wait gets `availableAt` = 08:00 in the outbox. `phone: 'daytime'` or `'anytime'` in the template decides. The pickup messages pass `expiresAt`: when the morning would come after the pickup deadline, the phone is passed over.

## Templates

A template is defined in code ([`notification-templates.ts`](../../../apps/api/src/notifications/notification-templates.ts)): an id and a zod schema of its variables. Today: `staff.test` (variable `name`), `customer.sign_in_link`, `customer.contact_link` and `customer.contact_changed` ([Customers](../customers/README.md)) and the seven order templates below (one sent by a sweep) and the two [fiscal receipt templates](#fiscal-receipt-emails). The texts live in ICU catalogs [`messages/en.json`](../../../apps/api/src/notifications/messages/en.json) and [`messages/uk.json`](../../../apps/api/src/notifications/messages/uk.json): `<id>.subject`, `<id>.body`, `<id>.action` (templates with an action) and a shared `layout.footer`. They are formatted with `use-intl/core`.

- **Locale fallback:** the requested locale (exact tag, then its language: `uk-UA` becomes `uk`), then the network default locale (settings, then `DEFAULT_LOCALE`), then `en`. A locale whose catalog lacks the template is skipped.
- **Output:** subject, a plain text part and an HTML part. The HTML uses one layout; every string variable is HTML-escaped there, the text part keeps variables as they are.
- Variables are validated when enqueued and again when rendered. Unknown templates or wrong variables throw `InvalidNotificationError`: a bug of the caller, never retried.

- **`display(values, locale, messages)`:** an optional function of a template that turns the validated variables into what the text sees: money through `formatMoney`, dates through `Intl` in the network time zone (variable `timeZone`), a delivery window as "start - end time". The third argument is the catalog of the locale, for a label built into a value (the delivery line of a receipt).
- **`action`:** the name of a URL variable (`orderUrl`). The HTML gets a button to it, labelled by the catalog key `<id>.action`; the text part gets `label: url`. The `href` is escaped. A catalog without `<id>.action` for a template with an action is skipped, like one without a subject.
- URL variables accept `http` and `https` only.
- **`phone`:** the template can go to a phone. Its text is the catalog key `<id>.sms`, one line, with values longer than 120 characters cut (links stay whole). It must not use the contact name: a visitor typed it, and anyone could send their own words to any number. Not for phones: the fiscal receipts.

A new template: add it to `notificationTemplates`, add its keys to both catalogs.

## Enqueue

```ts
await db.transaction(async (tx) => {
  // ...the business change...
  await notifications.enqueue(tx, {
    template: 'staff.test',
    to: { email: 'person@example.com', phone: '067 123 45 67' }, // what is known
    locale: 'uk',
    variables: { name: 'Anna' },
    orderId, // optional
    dedupeKey: `order:${orderId}:confirmed`, // optional
  });
});
```

- Runs in the caller's transaction: the message exists exactly when the business change does.
- Writes one row on the [first channel that reaches the contact](#channels) and one outbox message `notifications.requested`. It does not send anything.
- The email is validated as a single address (no lists, no display names); at most 254 characters. The phone is a number as typed.
- `expiresAt` (optional): the message is wrong from this time on; see [quiet hours](#phone).
- `dedupeKey` makes the call idempotent (unique column): a second call with the same key records nothing, adds no outbox message and returns `null`.
- Returns the notification id, or `null` when no channel reaches the contact, notifications are off or the key was used.
- `orderId` is a foreign key with `ON DELETE CASCADE`: the rows go with the order.

## The `notifications` table

| Column                     | Meaning                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| `id`                       | UUIDv7                                                           |
| `channel`                  | `email`, `sms` or `viber`, at most 30 characters                 |
| `template`                 | template id                                                      |
| `locale`                   | BCP 47 tag asked for; the fallback applies at render time        |
| `recipient`                | email address or E.164 phone number (personal data)              |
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
| TurboSMS refuses the number or the text (304, 305, 404, 406, 412, 413)            | `failed` at once, no retry                    |
| Any other TurboSMS refusal: balance, token, sender, limits                        | transient: retried                            |
| SMTP 5xx, `EENVELOPE`, `EMESSAGE`, `PermanentNotificationError`, invalid template | `failed` at once, no retry                    |
| `EAUTH`, SMTP 530 and 535 (wrong credentials)                                     | transient: retried                            |
| Everything else (network, timeouts, 4xx)                                          | transient: retried; `failed` after 8 attempts |

Credentials errors are transient on purpose: wrong credentials after a deploy are fixed by an operator, and must not burn the whole queue into `failed`. A row whose channel is no longer enabled becomes `failed`.

**At least once.** If the mail was sent but marking the row `sent` fails, the retry sends it again. [TurboSMS recognises the repeated request](#phone), a mail server does not. Exactly-once is impossible over SMTP (the server may accept a mail and the connection drop before the answer); a duplicate status email is harmless, a lost one is not.

**Metric.** `notifications_sent_total{channel,template,result}` with `result` one of `sent`, `retry`, `failed` ([observability](../platform/observability.md)).

## Retention

`NotificationRetention` deletes rows older than 180 days, daily at 03:00, in batches of 1000, only where the outbox relay runs. The recipient is personal data. `last_error` may contain the address, so it is kept only in the database and never written to logs.

## Endpoint

| Method and path            | Permission        | Result                                                        |
| -------------------------- | ----------------- | ------------------------------------------------------------- |
| `POST /notifications/test` | `settings:manage` | `202` `{ queued }`; `400` for an invalid body, email or phone |

Body `{ email? }` or `{ phone? }`; the default is the signed-in user's email. A phone that is not a mobile number is a `400`. It queues template `staff.test` in the user's locale (or `DEFAULT_LOCALE`). `queued` is `false` when no enabled channel delivers to such an address. The message goes out through the outbox, so the `202` does not prove delivery: read the mailbox or the phone ([guide](guides/owner.md)).

## Order messages

NTF-02 ([#66](https://github.com/DevAgassi/flower-network/issues/66)). [`OrderNotifier`](../../../apps/api/src/orders/order-notifier.service.ts) lives in the orders module; `OrderTransitions.changeState` calls it in its own transaction, so the message exists exactly when the transition does. It goes to `orders.contact_email` or, with a [phone channel](#phone), to `orders.contact_phone`.

| Event                                                                               | Template                 | Notes                                                                              |
| ----------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------- |
| `confirm`                                                                           | `order.confirmed`        | total, method, store, delivery window                                              |
| `mark_ready`                                                                        | `order.ready_for_pickup` | store address and phone, pickup deadline                                           |
| `dispatch`                                                                          | `order.in_delivery`      | delivery window                                                                    |
| `complete`                                                                          | `order.delivered`        | courier orders only                                                                |
| `cancel`                                                                            | `order.cancelled`        | reason `unpaid` (system actor, order was `placed`, online, not paid), else `store` |
| `expire_pickup`                                                                     | `order.pickup_expired`   |                                                                                    |
| `start_assembly`, `complete` of a pickup order, payment events (`pay`, `fail`, ...) | none                     |                                                                                    |

- **Variables** of each template: [`notification-templates.ts`](../../../apps/api/src/notifications/notification-templates.ts). Every one has `number`, `name` and `orderUrl`.
- **Dedupe key:** `order:<orderId>:<event>`, so a repeated transition never sends twice.
- **Locale and link:** `orders.locale`; null becomes the network default locale (settings, then `DEFAULT_LOCALE`), and the store name and address are read in the same locale. `orderUrl` is `STOREFRONT_URL/<locale>/orders/<token>`; `STOREFRONT_URL` is required in production while `email` is enabled ([configuration](../platform/configuration.md)).
- **Store data:** `LocationsService.storeContact(tx, id, localeTag)` gives the store name, address (translated, per-field fallback) and phone.
- **Errors:** `InvalidNotificationError` is logged (order number and template, no address) and does not block the transition; any other error propagates.

### Fiscal receipt emails

FSC-02. Two more order templates, `order.fiscal_receipt` (a sale) and `order.fiscal_return_receipt` (a refund), in en and uk. They are not sent by a state transition: `FiscalRegistrar` enqueues one through `OrderNotifier.fiscalReceipt` in the transaction that marks an **online** `sale` or `return` document `registered` ([Fiscal](../fiscal/README.md#registration)). No contact email, no mail; counter receipts send none.

- **Dedupe key:** `fiscal:<documentId>`, so a repeated registration step queues one mail.
- **Variables:** the common order ones (`number`, `name`, `orderUrl`), `fiscalNumber`, `registeredAt`, `total`, `currency`, `lines` (`name`, `quantity`, `amount`; a delivery line has an empty name and is labelled from the catalog key `order.fiscal_receipt.delivery`), `receiptUrl` (optional, http or https: the provider's receipt) and `timeZone`.
- **Display:** the total and line amounts through `formatMoney`, the time in the network time zone, `lines` as one text line each, a receipt link only when there is one.

### Pickup reminder email

NTF-04 ([#203](https://github.com/DevAgassi/flower-network/issues/203)). Template `order.pickup_reminder` (en, uk) warns that a ready pickup order expires soon. It is not sent by a state transition: [`PickupReminder`](../../../apps/api/src/orders/pickup-reminder.service.ts) enqueues it through `OrderNotifier.pickupReminder` ([when and why](../orders/order-states.md#pickup-reminder)).

- **Dedupe key:** `order:<orderId>:pickup_reminder`.
- **Variables:** the same as `order.ready_for_pickup` (store address and phone, pickup deadline); the action button opens `orderUrl`.
- **Late reminders** (less than 15 minutes before the deadline) are dropped.

Tests: [`order-notifications.e2e-spec.ts`](../../../apps/api/test/order-notifications.e2e-spec.ts), [`order-notifier.service.spec.ts`](../../../apps/api/src/orders/order-notifier.service.spec.ts), [`order-templates.spec.ts`](../../../apps/api/src/notifications/order-templates.spec.ts), [`pickup-reminder.spec.ts`](../../../apps/api/src/orders/pickup-reminder.spec.ts).

## Sign-in link

IAM-03, IAM-05. Template `customer.sign_in_link` (en, uk): variables `url` (http/https) and `minutes` (15); the action button (`action: 'url'`, catalog key `customer.sign_in_link.action`) opens the link. [`CustomerAuthService`](../../../apps/api/src/customers/customer-auth.service.ts) enqueues it to the typed email or phone (`phone: 'anytime'`), in the requested locale, else the network default. There is no dedupe key: every request is a new message. The link stays in the `notifications` row variables until [retention](#retention); its token is dead after one use, and after 15 minutes (24 hours at most: [Limits](../customers/README.md#limits)).

Two more templates belong to the [contacts](../customers/README.md#contacts) of an account (IAM-09). `customer.contact_link` is sent instead of the sign-in link when the customer adds a contact: the same variables and rules, another text. `customer.contact_changed` tells the mailbox of the account that a contact was added or removed; it is email only.

`Notifications.reaches('email' | 'phone')` tells whether an enabled channel takes such an address; the sign-in form offers only those methods. Test: [`customer-templates.spec.ts`](../../../apps/api/src/notifications/customer-templates.spec.ts).

## Not yet

- Delivery reports of SMS and Viber: `sent` means that the provider accepted the message.
- Staff alerts, a staff screen for the notification log, customer opt-out and choice of the channel.
