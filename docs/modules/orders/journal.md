---
title: Orders journal
module: orders
kind: journal
audience: [developer]
---

# Orders journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

## 2026-12-22 · Default GIN indexes stopped a single write for 0.2 s (ORD-07)

**Symptom.** In the write benchmark of the trigram indexes on 1,000,000 orders, the average update cost only 0.1 ms more than without them, but one update took 210 ms.

**Cause.** By default (`fastupdate = on`) a GIN index collects new entries in a pending list and moves them into the index in one batch when the list is full (4 MB). The write that fills the list does the whole batch. Every search also reads the pending list.

**Fix.** The four indexes are created with `fastupdate = off`. Each write costs a little more (about 0.25 ms for an insert, 0.35 ms for an update), and the longest one stayed under 12 ms.

**Lesson.** For an index on a table written at checkout, compare the slowest writes too, not only the average.

## 2026-12-22 · A search by name or email also found the phones of strangers (ADM-08)

**Symptom.** In the browser smoke a search for a buyer's name with a tag like `mxym06k4` returned the three expected orders and one of somebody else.

**Cause.** The phone search took the digits out of any term. `mxym06k4` holds `064`, and so did the phone of the stranger. A real email such as `olena1985@example.com` would do the same with `1985`. The customer search (IAM-08) and the counter pickup search (POS-05) had the same rule.

**Fix.** [`phoneDigits`](../../../apps/api/src/database/phone-search.ts) returns digits only for a term written like a phone: digits, spaces and `+ - . ( ) /`. All three searches use it.

**Lesson.** When one search box covers several fields, decide first which fields the term can mean. Do not strip a term down until it fits a field.

## 2026-12-13 · Tests that move the pickup deadline back broke on the reminder CHECK (NTF-04)

**Symptom.** After `pickup_reminder_at` was added, two existing e2e tests failed with a violation of `orders_pickup_reminder_before_deadline`: they move `pickup_expires_at` into the past to make an order expire.

**Cause.** `mark_ready` now sets the reminder time a few hours before the deadline, and the CHECK requires `pickup_reminder_at < pickup_expires_at`. Moving only the deadline earlier puts it before the reminder.

**Fix.** Those tests set `pickupReminderAt: null` in the same update. The seed's backdated `mark_ready` sets both columns with `pickupReminderAt()` (null for a zero hold).

**Lesson.** Any code or test that rewrites `pickup_expires_at` rewrites `pickup_reminder_at` with it, either through `pickupReminderAt()` or to null.

## 2026-12-12 · A return could not tell which sale movement belonged to which order line (ORD-04)

**Symptom.** To book returned pieces at their sale cost, a return needs the batches each order line consumed. A kit line and a single-rose line of the same order both consume roses, and nothing said which pieces went to which line.

**Cause.** Sale movements carry only `source = order/<id>`; `consume` maps movements to reservation rows by position in memory and keeps only the line total (`order_items.cost`). The movement-to-line link is never stored.

**Fix.** `StockReservations.saleBasis` takes the variants and pieces per line from the order's `consumed` reservations (they keep `source_line_id`) and the cost per variant as the average over the order's sale movements, with the earliest batch date ([Returns](returns.md#sale-basis)). No backfill that would guess the link by id order. A line whose basis is missing is refused at create (`409 no_sale_record`) instead of failing at receive.

**Lesson.** When a later document must reverse a movement per line, the link has to come from a row that stores the line (here the reservation); averaging per variant inside one document is exact enough and stable across several returns.

## 2026-12-12 · The spec described a BullMQ worker for the online-payment hold (PLT-14)

**Symptom.** The design document said an unpaid online order loses its 15-minute reserve through a BullMQ worker, and also that PAY-01 built it as a cron sweep. The two lines disagreed.

**Cause.** The first line was written before PAY-01; the second was added after, and the first was never corrected.

**Fix.** The code is the cron sweep `PaymentExpiry` over `orders.payment_expires_at`. [States and transitions](order-states.md#payment-expiry) describes only that.

**Lesson.** When an implementation replaces a design, rewrite the old line in the same change, not only add a note after it.

## 2026-12-04 · PostgreSQL 17 has no `uuidv7()`, so the history backfill needed its own ids (ORD-05)

**Symptom.** The migration that backfills `state_changes` for existing orders had no way to make ids that sort like the ones the application creates.

**Cause.** Primary keys are UUIDv7 made in the application (`uuid` package). PostgreSQL 17 has no `uuidv7()`; `gen_random_uuid()` is random, so backfilled rows would sort among new ones and the timeline would be out of order.

**Fix.** [`0030_state_changes.sql`](../../../apps/api/drizzle/0030_state_changes.sql) defines a `pg_temp` function that builds a v7-shaped id: the entity's creation time in the first 48 bits, version 7, random bits after. Backfilled ids sort by entity creation time and before every later row. The milliseconds are `floor(extract(epoch …) * 1000)`: a plain `::bigint` cast rounds the microseconds, so the id was 1 ms ahead of the time the driver returns (the e2e check caught it).

**Lesson.** A migration that creates rows with time-ordered ids builds them in SQL from the entity's own time; it must not use `gen_random_uuid()`.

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
