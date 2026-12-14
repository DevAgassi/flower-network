---
title: Analytics journal
module: analytics
kind: journal
audience: [developer]
---

# Analytics journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### A waiting refresh read data older than the caller's writes

- **When:** 2026-12-14 · ANL-01 (#76)
- **Symptom:** an explicit refresh that had to wait for another run could produce views that missed the caller's own earlier writes.
- **Cause:** a blocking `pg_advisory_xact_lock` inside a `repeatable read` transaction. The snapshot is taken at the first statement, before the lock wait, so after the wait the refresh still reads the data as of the moment it started waiting.
- **Fix:** [`analytics-refresher.service.ts`](../../../apps/api/src/analytics/analytics-refresher.service.ts): each attempt is its own transaction with `pg_try_advisory_xact_lock`; a waiting run sleeps 100 ms and tries again in a fresh transaction, so the snapshot always starts after the lock is taken.
- **Lesson:** never wait for a lock inside a `repeatable read` transaction. Poll a try-lock and start a new transaction for each attempt.

### The analytics checks of db:verify must not write

- **When:** 2026-12-14 · ANL-01 (#76)
- **Symptom:** the invariants on the materialized views need fresh views, but `pnpm db:verify` is read-only and is also run on a database that holds data to keep.
- **Cause:** `REFRESH MATERIALIZED VIEW` writes: it replaces the stored result.
- **Fix:** `checkAnalytics` in [`invariants.ts`](../../../apps/api/src/seed/invariants.ts) refreshes the views and runs the analytics checks inside a transaction that it always rolls back (a private transaction, so a plain `REFRESH` is enough). Given a `Transaction`, it opens a savepoint.
- **Lesson:** a check that needs a write runs in a transaction that is rolled back, so it leaves no trace; keep such checks apart from the plain read-only ones.
