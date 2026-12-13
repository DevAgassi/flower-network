---
title: Fiscal journal
module: fiscal
kind: journal
audience: [developer]
---

# Fiscal journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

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
