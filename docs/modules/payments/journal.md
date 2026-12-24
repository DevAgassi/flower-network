---
title: Payments journal
module: payments
kind: journal
audience: [developer]
---

# Payments journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

## 2026-12-14 · A per-order limit let a refund cover another return's value (PAY-06)

**Symptom.** To list received returns awaiting a refund, each return needed its own "refunded" sum. Summing the refunds linked to each return would have shown a return as over-refunded and its sibling as still due, although the order's goods were paid back in full.

**Cause.** PAY-03 checked a `return` refund against the whole order (all received returns minus all `return` refunds), while the refund still named one return. A refund linked to RA-1 could use up RA-2's value. The refunded sum per return could not be derived from the links.

**Fix.** Each return stores its own `refund_value` (the growth of the order's returned value when it is received, so the shares add up exactly) and `refunded` (an increment by `RefundsService`). The `return` limit is per return from now on. The backfill `0047` spreads an order's old return refunds over its returns in received order, each up to its value, and `db:verify` compares `refunded` with the refunds per order, not per return.

**Lesson.** When a limit is checked at one level (the order) but the record names a finer one (the return), the finer level cannot be reported later. Check the limit at the level the record names, or do not let the record name it.

## 2026-12-12 · LiqPay refunds cannot be retried or checked (PAY-03)

**Symptom.** A refund request to LiqPay that timed out left no way to tell whether the customer got the money. Asking again could pay twice, and marking it `failed` could make staff pay a second time.

**Cause.** LiqPay's refund call has no idempotency key, and its status API does not report refunded amounts, so neither a retry nor a check can settle the question. Only an explicit error answer is a refusal; a timeout, an HTTP error, an unreadable body or an in-progress status says nothing.

**Fix.** `LiqPayProvider.refund` throws on anything but a clear answer, and `RefundsService` leaves that refund `pending` (it counts against every limit) and answers `502 refund_outcome_unknown` with the refund id. A person checks the provider's merchant cabinet and resolves it once as completed or failed. There is no automatic retry and no automatic `failed`.

**Lesson.** When an outside call that moves money can be neither repeated nor read back, an unknown outcome is its own state: keep the record, count it against the limits and hand the decision to a person. Never map "no answer" to success or to failure.

## 2026-12-12 · The spec named a single provider variable, a `refunds` table and `P…` numbers (PLT-14)

**Symptom.** The design document described one `PAYMENT_PROVIDER` variable, a `refunds` table and a human-readable `P…` number for each payment. None of these exist in the code.

**Cause.** The document was written before PAY-01 and PAY-02. PAY-02 replaced the single variable with the `PAYMENT_PROVIDERS` list; refunds wait for PAY-03; payments are identified by their UUIDv7 and `provider_ref`.

**Fix.** [Payments](payments.md) describes `PAYMENT_PROVIDERS` and the built tables only (`payments`, `payment_events`).

**Lesson.** A numbering scheme in a design is a promise only when a table column carries it; check the schema before documenting a number.

## 2026-12-04 · Two concurrent webhooks deadlocked on the payment row (PAY-02)

**Symptom.** Two webhooks for the same payment, sent at the same time, made PostgreSQL abort one of them with a deadlock.

**Cause.** The insert into `payment_events` has a foreign key to `payments`, so it takes a `KEY SHARE` lock on the payment row. Both transactions took that lock first, then `settleIn` asked for `FOR UPDATE` on the same row, and each waited for the other.

**Fix.** The webhook transaction locks the payment `FOR UPDATE` first, then inserts the event, then calls `settleIn`. The second webhook waits for the first and then finds a duplicate.

**Lesson.** Take the strongest lock on a row before any statement that takes a weaker one implicitly, and remember that a foreign key insert locks the parent row.

## 2026-12-04 · A late success after a failure was silently dropped (PAY-02)

**Symptom.** A customer paid and the order stayed unpaid, with no error anywhere.

**Cause.** `settle` is idempotent: a payment that is not `pending` is returned unchanged. A payment already settled `failed` (a declined card, then a retry on LiqPay's page; or an attempt closed as `abandoned` that was paid after all) ignored the later `success`, so the money was taken and never recorded.

**Fix.** One exception to idempotency: `completed` after `failed` is recorded, with a warning. `failed` still never overrides `completed`. The order side accepts `failed` → `paid`.

**Lesson.** "Settled means final" is wrong when the outcome comes from an outside system: a failure is a guess, a success is a fact. Never drop a success silently.

## 2026-12-24 · WayForPay behaves differently from its documentation (PAY-05)

**Symptom.** Requests to the public test merchant showed four things the wiki does not say. A status request for an unknown order, or one with a wrong signature, answers `Declined`. The callback is JSON labelled `application/x-www-form-urlencoded`, so the parsed body is one long form key. The customer comes back to the order page with a `POST`, not a `GET`. A callback can arrive 45 seconds after the event.

**Cause.** `Declined` is WayForPay's general "no", for payments and requests alike. The other three are how its servers work.

**Fix.** A payment fails only on a `Declined` that carries its amount. The callback is read from the raw body. The order page answers `POST` with a redirect. The local fake copies all of it, and the unit tests use a captured callback.

**Lesson.** Before writing an adapter, call the provider's test account and keep its real answers for the tests and the fake. A fake written from the documentation only repeats its mistakes.
