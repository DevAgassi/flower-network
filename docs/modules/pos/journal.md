---
title: POS journal
module: pos
kind: journal
audience: [developer]
---

# POS journal

Problems we hit in the POS module and how we solved them. Newest first; format: [docs/README.md](../../README.md#journal-entries).

### A name search found another order by its phone

- **When:** 2026-12-13 · POS-07 (#212), CI
- **Symptom:** `pos-handover.e2e-spec.ts` "searches by the recipient name…" failed once in CI with an extra order in the result, and passed on the run before with the same code.
- **Cause:** the pickup query also matches phone digits as soon as it holds 3 digits. The searched names carried the random test tag (`e2e` + hex), so their digits sometimes matched the phone of another order in the shared database.
- **Fix:** the names the spec searches for have no digits (`lettersOnly` turns digits into g–p).
- **Lesson:** a test value searched through a field that also matches other fields (digits → phone) must not contain what those fields match. Check what the query extracts from the text, not only the field you meant.

### Rounding specs clashed through a global setting

- **When:** 2026-12-13 · POS-07 (#212)
- **Symptom:** e2e specs that sell in cash failed or passed depending on which spec ran before, and a user cleanup failed with a foreign key error after a spec had changed the settings.
- **Cause:** the cash rounding step is a singleton row in `settings`, and the e2e specs share one development database, so a step set by one spec changes the cash due in another. A `PATCH /settings` also sets `settings.updated_by` to the test user, which then cannot be deleted.
- **Fix:** the rounding cases live in their own spec with their own database ([`pos-cash-rounding.e2e-spec.ts`](../../../apps/api/test/pos-cash-rounding.e2e-spec.ts)); [`fiscal.e2e-spec.ts`](../../../apps/api/test/fiscal.e2e-spec.ts) sets the shift's step directly on the row. A spec that patches the settings must also reset `settings.updated_by` before it removes its test users.
- **Lesson:** a setting that changes money is global state: test it in a spec with its own database, and give a shift its step directly when the setting is not the subject.

### SSE streams kept the API from shutting down

- **When:** 2026-12-05 · POS-03 (#70)
- **Symptom:** review found that `app.close()` would wait on open feed streams for up to 15 minutes, the stream lifetime.
- **Cause:** Nest closes the HTTP server after `beforeApplicationShutdown`, and open SSE responses keep `server.close()` pending.
- **Fix:** [`PosFeed`](../../../apps/api/src/pos/pos-feed.service.ts) completes all streams in `beforeApplicationShutdown`, before the HTTP server closes.
- **Lesson:** any long-lived response must be ended in a shutdown hook that runs before the HTTP server closes.

### Item count was 0

- **When:** 2026-12-05 · POS-05 (#72)
- **Symptom:** the first e2e run of the pickup list returned `itemCount` 0 for orders that had lines.
- **Cause:** Drizzle renders `${orders.id}` unqualified inside a correlated subquery, so the name bound to the `order_items` column of the subquery's own scope and not to the outer order.
- **Fix:** the outer column is qualified by hand as `"orders"."id"` in [`OrdersService.readyPickups`](../../../apps/api/src/orders/orders.service.ts).
- **Lesson:** qualify the outer columns of a correlated subquery by hand (the same happened in PRI-02).

### A race test passed without testing the race

- **When:** 2026-12-05 · POS-02 (#69)
- **Symptom:** the e2e test "sales in flight count in the close" fired six sales and a close together and always passed, also when no sale ever waited for the close.
- **Cause:** `Promise.all` over HTTP calls does not decide which transaction takes the shift lock first; the case "a sale waits for a close, then finds the shift closed" may never happen in a run.
- **Fix:** a second test holds the shift `FOR UPDATE` in its own transaction, starts the sale, polls `pg_stat_activity` until the sale waits on a lock (`wait_event_type = 'Lock'`), then closes the shift and commits; the sale must get `409 shift_not_open`.
- **Lesson:** to test a lock wait, hold the lock yourself and wait for the waiter in `pg_stat_activity`; parallel requests alone do not prove the order of events.

### The ticket showed under the closing report

- **When:** 2026-12-05 · POS-02 (#69)
- **Symptom:** in the browser smoke, the Z-report appeared with the product search and the ticket still below it.
- **Cause:** the report is local state set at once, while the counter hides only when the reloaded shift query says there is no open shift.
- **Fix:** on close, `/pos` writes "no open shift" into the query cache before the reload.
- **Lesson:** when a screen hides part of itself on a server change, update the query cache at once; a reload leaves a window.

### Test cleanup failed on kit rows

- **When:** 2026-12-05 · POS-01 (#68)
- **Symptom:** the e2e cleanup of [`pos.e2e-spec.ts`](../../../apps/api/test/pos.e2e-spec.ts) failed with a foreign key error when deleting `product_variants`.
- **Cause:** the spec creates a kit (bouquet), and `variant_components` rows reference variants on both sides (the kit and its component).
- **Fix:** delete the `variant_components` rows of both sides before the variants.
- **Lesson:** an e2e spec that creates kits deletes `variant_components` (kit side and component side) before `product_variants`.

### A test guessed a SKU the catalog had changed

- **When:** 2026-12-05 · POS-01 (#68)
- **Symptom:** a search or lookup by the SKU a test had sent found nothing.
- **Cause:** the catalog uppercases SKUs on write, so the stored SKU differs from the one in the request.
- **Fix:** the tests read the SKU from the API response.
- **Lesson:** never assume the SKU you sent is the one stored; read it back from the response.
