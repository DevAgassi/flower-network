---
title: Inventory journal
module: inventory
kind: journal
audience: [developer]
---

# Inventory journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### A bouquet's cost is only known inside the ledger call

- **When:** 2026-11-29 · INV-06 (#47)
- **Symptom:** the `assembly_produce` line needs a unit cost, but which component batches FIFO consumes (and what they cost) is decided inside the same `applyMovements` call, and only one call per transaction is allowed.
- **Cause:** `batch.unitCost` had to be fixed before the call.
- **Fix:** `batch.costOfLines` in [`stock-plan.ts`](../../../apps/api/src/inventory/stock-plan.ts) and [`batch-plan.ts`](../../../apps/api/src/inventory/batch-plan.ts): the planner derives the unit cost from the shares of earlier lines. See [Stock batches](batches.md#fifo-rules).
- **Lesson:** when a document's output value depends on what the ledger picks, derive it inside the planner, not before or after the call.

### A transfer loss must remove the pieces the same call just added

- **When:** 2026-11-29 · INV-04 (#45)
- **Symptom:** a `transfer_loss` at the receiver had to remove exactly the pieces the same receipt had just added with `transfer_in`, but FIFO took the receiver's older own stock first, and the INV-03 `batchId` pinning only accepts batches that were open before the call.
- **Cause:** batch ids are generated inside the ledger call, so the caller cannot know them in advance.
- **Fix:** `StockMovementLine.fromLine` in [`stock-plan.ts`](../../../apps/api/src/inventory/stock-plan.ts) and [`batch-plan.ts`](../../../apps/api/src/inventory/batch-plan.ts): pin a removing line by the index of an earlier adding line of the same call. See [Stock batches](batches.md#fifo-rules).
- **Lesson:** when a document adds and removes in one call, address the new batches by line, not by id.

### Ledger checks saw mismatches that were never committed together

- **When:** 2026-12-13 · INV-08 (#79)
- **Symptom:** in the full e2e run, two `inspect` calls in one transaction counted 7, then 14 `stock_equals_ledger` violations, although every writer commits stock and movements together and `db:verify` afterwards found none.
- **Cause:** the transaction was `read committed`: each check statement takes a new snapshot, so it saw other specs' cleanup (several separate deletes) half done.
- **Fix:** the reconciliation runs all checks in one `repeatable read` transaction ([Reconciliation](ledger.md#reconciliation)); the e2e helper does the same.
- **Lesson:** checks that compare tables must read one snapshot; under `read committed` a sequence of statements is not consistent, even when every writer is.
