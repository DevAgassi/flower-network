---
title: Notifications journal
module: notifications
kind: journal
audience: [developer]
---

# Notifications journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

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
