---
title: Procurement journal
module: procurement
kind: journal
audience: [developer]
---

# Procurement journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### Validation inside the receipt transaction starved the pool

- **When:** 2026-11-29 · PRC-02 ([#43](https://github.com/DevAgassi/flower-network/issues/43))
- **Symptom:** none in tests; found in review. Posting a receipt checked the supplier, location and variants with `this.db` while the receipt's transaction held a connection.
- **Cause:** each check took a second connection from the pool while the first was held (with the receipt row lock). Under parallel postings every connection can end up waiting for another one, so the pool starves.
- **Fix:** `SuppliersService.assertActive`, `LocationsService.assertActive` and `CatalogService.assertStockable` take an optional `db: Database | Transaction`; [`GoodsReceiptsService`](../../../apps/api/src/procurement/goods-receipts.service.ts) passes `tx`.
- **Lesson:** a helper that queries from inside a transaction must accept the transaction. Never use `this.db` while holding a transaction connection.

### Money input crashed on text, and drizzle-kit rejected a bigint default

- **When:** 2026-11-29 · PRC-02 ([#43](https://github.com/DevAgassi/flower-network/issues/43))
- **Symptom:** a cost of `"abc"` crashed the BigInt transform instead of giving `400`; `db:generate` failed on a `bigint` column with `default(0n)`.
- **Cause:** zod 4 keeps running later checks after a failed `.regex`, so the BigInt transform ran on the bad string. drizzle-kit cannot serialize a bigint default value.
- **Fix:** the refine is guarded with a digits test and the value is converted with `.pipe(z.transform(...))` ([`money.contract.ts`](../../../apps/api/src/openapi/money.contract.ts)). The column default is written as ``default(sql`0`)``.
- **Lesson:** do not assume a failed check stops later ones in zod 4; convert in a `pipe` step. For bigint defaults in a Drizzle schema use `sql`.
