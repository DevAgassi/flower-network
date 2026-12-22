---
title: Notifications journal
module: notifications
kind: journal
audience: [developer]
---

# Notifications journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

## 2026-12-22 · An idempotency key that also remembers refusals (NTF-03)

**Symptom.** Found while reading the TurboSMS documentation, before any message was sent: with the notification id as `sequence_id`, a message refused for an empty balance would never go out, even after a top-up.

**Cause.** TurboSMS stores the result of a request by its `sequence_id` for 30 days, whatever the result was, and answers a repeated id with the stored one (code 507). The id protects against a second message after a lost answer, but it also freezes a refusal.

**Fix.** The id is `<notification id>:<n>`. A stored refusal moves on to the next `n`; a lost answer is repeated with the same one. Every delivery walks from `n = 0`, so no extra state is stored.

**Lesson.** Before you use a provider's idempotency key, find out whether it stores failures too. If it does, the key belongs to an attempt whose result is unknown, not to the message.

## 2026-12-22 · Email habits that are wrong for a phone (NTF-03)

**Symptom.** Switching the existing order messages to SMS would have rung phones at 05:30 (an order ready at 08:30 with a 24-hour hold is reminded 3 hours before the deadline), and any script placing orders paid in the store could have sent SMS to any number.

**Cause.** The events were designed for email: it is free, silent and useless to an attacker. An order paid in the store is confirmed by the checkout itself, so its message had no human or payment behind it.

**Fix.** Quiet hours with `availableAt` in the outbox, a deadline after which the message is dropped, and no phone message until the order is paid or staff has acted on it.

**Lesson.** A new channel is not only a new transport. For every event ask who triggers it, what it costs and at what hour it arrives.

## 2026-12-05 · The test mail timed out in CI once a second spec ran "alone" (POS-04)

**Symptom.** In CI, `POST /notifications/test > renders in English for an English user` failed with `The outbox did not deliver in time`: the notification row never turned `sent` within 10 s.

**Cause.** POS-03 added `pos-orders.e2e-spec.ts` to the `ALONE` list of [`vitest.config.e2e.ts`](../../../apps/api/vitest.config.e2e.ts). Both files went into the one `e2e-alone` project, and vitest runs the files of a project in parallel, so the two apps and their outbox relays were alive at the same time. The pos-orders relay claimed the test mail and sent it through the real email channel, which has no SMTP server in CI. The row stayed `pending` for a retry.

**Fix.** Every file in `ALONE` now gets a project of its own (`e2e-alone-1`, `e2e-alone-2`, …) with its own `sequence.groupOrder`, so they run one after another.

**Then.** Running alone exposed a second flaky test: `pos-orders.e2e-spec.ts > GET /pos/locations/{id}/feed > sends ready, then an order event…` took the first `order` event of the store's stream. Without the other spec's relay, the outbox messages of the file's earlier tests (same store) now reached the stream late and came first. The test now watches only the events of the order it placed.

**Lesson.** A "run alone" group of more than one file is no longer alone. Isolation by `groupOrder` takes one group per file. Changing how specs are scheduled changes which messages reach a test and when, so run the full e2e suite after such a change.

## 2026-12-04 · The test mail was missing from the capture in the full e2e run (PRI-02)

**Symptom.** `POST /notifications/test > sends the test mail…` failed now and then in the full `test:e2e` run with `expected undefined to be defined`, and always passed alone. The notification row was `sent`, but the capturing channel held no message for the recipient.

**Cause.** Every e2e spec boots its own app, and each app runs an outbox relay on the shared dev database. Any relay may claim any message. Only the notifications spec replaces the email channel with a capturing one; when another spec's relay claimed the message first, it sent the mail through the real channel (Mailpit) and marked the row `sent`. Counting per recipient (entry below) cannot help, because the message never reaches this app.

**Fix.** [`vitest.config.e2e.ts`](../../../apps/api/vitest.config.e2e.ts) splits the e2e run into two project groups: every other spec runs in parallel first, then the notifications spec runs alone (`sequence.groupOrder`), when no other relay is alive.

**Lesson.** A spec that replaces a provider of an outbox handler must not run next to apps with the real provider: the outbox gives a message to whichever relay claims it first. Run such a spec alone, or check the result through a source every relay shares (the database row).

## 2026-12-04 · A notifications e2e test failed only next to the order-email spec (NTF-02)

**Symptom.** `completes without sending when the row is deleted before the relay runs` passed alone but failed when run together with `order-notifications.e2e-spec.ts`: the channel's send count grew by about ten.

**Cause.** The test runs `OutboxRelay.runOnce()`, and the relay delivers every pending message in the shared dev database, including the order emails the other spec had just queued. The test compared the channel's global send count.

**Fix.** The capturing channel counts send attempts per recipient (`callsTo`), and every assertion checks only the recipient its test created.

**Lesson.** In e2e on a shared database, assert only on data the test created. A global counter breaks as soon as another spec produces the same kind of work.

## 2026-12-04 · A slow SMTP server could strand a notification as `pending` (NTF-01)

**Symptom.** Found in review, not in production: a mail that takes longer than the relay's 10 s publish timeout could stay `pending` forever without being sent or failed.

**Cause.** The sender holds the row lock (`FOR UPDATE SKIP LOCKED`) while it waits on SMTP, and nodemailer waits up to 10 minutes by default. The relay gives up after 10 s and redelivers. The redelivery found the row locked and returned without an error, so the outbox marked the message processed. If the first delivery then failed, no message was left to retry the row.

**Fix.** A `pending` row locked by someone else is now a retryable error (no attempt counted), so the message stays in the outbox until the row is settled. SMTP timeouts are 5 s connect, 5 s greeting and 8 s socket.

**Lesson.** In an outbox handler, "someone else is working on it" is not "done". Complete the message only when the handler can see the final state.

## 2026-12-04 · The outbox cannot limit attempts per handler (NTF-01)

**Symptom.** An SMTP outage of a few minutes would either drop notifications after a handful of quick retries or, with the outbox defaults, keep retrying with a one-second backoff and hammer the mail server.

**Cause.** `@nestjs/outbox` has only module-level retry options: one attempt budget and one backoff for every topic. There is no per-handler attempt limit.

**Fix.** The handler counts its own attempts in `notifications.attempts` and marks the row `failed` after 8; the outbox module takes a per-topic backoff function ([`outbox.module.ts`](../../../apps/api/src/outbox/outbox.module.ts)) that gives `notifications.requested` 30 s doubling up to 10 min (about 35 minutes in total) and leaves other topics on the default.

**Lesson.** A library's retry options are global; anything that needs its own limit keeps the count in its own data. Keep the handler's limit below the library's budget, so the handler decides when to give up.
