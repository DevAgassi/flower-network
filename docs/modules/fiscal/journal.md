---
title: Fiscal journal
module: fiscal
kind: journal
audience: [developer]
---

# Fiscal journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

## 2026-12-13 · A test that switched fiscalization off stalled the online queue (FSC-02)

**Symptom.** In `fiscal-online.e2e-spec.ts` the tests after a "fiscalization off" case waited for registrations that did not come within the test timeout.

**Cause.** The outbox relay of the test app kept delivering `fiscal.document.recorded` while a test had the provider switched off. The registrar treats "provider not enabled" as transient: the head document of the online queue got a 30 s backoff, and the whole queue waited behind it.

**Fix.** The test's stand-in for `FiscalProviders` answers `get(name)` with the scripted provider whatever is switched on; only `current()` (what the recorders ask) follows the switch. The spec runs alone (`ALONE` in `vitest.config.e2e.ts`): it owns the network's single open online shift.

**Lesson.** A queue that never drops a document also never forgets a backoff. A test that changes configuration under a running relay must keep the registration side stable, or it slows every later test of the same queue.

## 2026-12-13 · No lock upgrade on the online shift (FSC-02)

**Symptom.** Found in design: a receipt that held the open online shift `FOR SHARE`, found it stale and then took it `FOR UPDATE` to close it would deadlock with a second receipt doing the same.

**Cause.** Two transactions holding a share lock on one row both waiting to upgrade it is a deadlock: each waits for the other's share lock.

**Fix.** `openOnlineShift` checks staleness with a plain read first and closes a stale shift (`FOR UPDATE`, re-checked as `closed_at is null`) before taking any share lock; only then it takes the open shift `FOR SHARE` or opens a new one.

**Lesson.** Never upgrade a row lock taken by many transactions at once; decide before locking which lock you need.

## 2026-12-13 · `seq` order is not commit order (FSC-01)

**Symptom.** Review proposed an invariant "no document of a store is registered while one with a lower `seq` is still pending". It would fail on correct data.

**Cause.** `seq` is an identity, taken at insert, not at commit. Two counter sales of one store run in parallel (both hold the cash shift `FOR SHARE`); the one with the higher `seq` may commit first and be registered before the other exists for the registrar.

**Fix.** The registrar relies on order only where it matters: a document that must follow others (close, cash in / out, a counter refund) takes the shift `FOR UPDATE`, so it waits for every sale in flight and gets its `seq` after they commit; `shift_open` commits with the shift. The invariant `fiscal_shift_registered_in_order` checks what is guaranteed: within a shift nothing is registered before its `shift_open` or after its `shift_close`.

**Lesson.** An identity or UUIDv7 orders inserts, not commits. Before trusting it as a queue order, name the lock that makes the commit order match.

## 2026-12-13 · A sale could fail on its receipt (FSC-01)

**Symptom.** Found in design: `allocateReceiptLines` threw when the receipt amount was positive but every line was worth 0 (free lines plus an order-level surcharge). The throw would have rolled back the counter sale.

**Cause.** Proportional sharing has no proportion when all weights are zero.

**Fix.** The item lines share such an amount equally; only a positive amount with no item line at all still throws (a bug of the caller).

**Lesson.** Code that runs inside a money transaction of another module must not be able to fail on data that module accepts.
