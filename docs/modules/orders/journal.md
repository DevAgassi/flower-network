---
title: Orders journal
module: orders
kind: journal
audience: [developer]
---

# Orders journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

## 2026-12-03 · Order e2e specs broke when sales began to need batches (ORD-03)

**Symptom.** After ORD-03 the existing order e2e specs failed: `complete` answered 500, and the cleanup failed on a foreign key.

**Cause.** The specs inserted `location_stocks` rows directly, with no batches, so the sale found no FIFO batch. They also deleted their locations while `stock_reservations` still referenced them.

**Fix.** [`stock-helpers.ts`](../../../apps/api/test/stock-helpers.ts): `receiveStock` stocks through the ledger, `purgeStock` deletes the reservations first.

**Lesson.** A test that sells must stock through the ledger. Any spec that places orders purges the reservations before it deletes its locations.

## 2026-11-30 · drizzle-kit cannot serialize a `bigint` column default (ORD-01)

**Symptom.** `drizzle-kit generate` failed with `TypeError: Do not know how to serialize a BigInt` after adding `payment_total`.

**Cause.** The column was declared `bigint(..., { mode: 'bigint' }).default(0n)`; drizzle-kit writes defaults into its JSON snapshot with `JSON.stringify`, which has no `bigint` support.

**Fix.** `.default(sql\`0\`)`: the default is SQL, the app still reads a `bigint`.

**Lesson.** A money column default is written as SQL (`sql\`0\``), never as a `bigint` literal.
