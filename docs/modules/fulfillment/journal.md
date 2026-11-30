---
title: Fulfillment journal
module: fulfillment
kind: journal
audience: [developer]
---

# Fulfillment journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

## 2026-11-30 · The seed could not find DeliveryZonesService (FUL-02)

**Symptom.** `pnpm db:seed` failed with `Nest could not find DeliveryZonesService element`.

**Cause.** `SeedModule` imports the business modules it needs explicitly instead of `AppModule`, so a module the seed starts writing through is missing from its injector.

**Fix.** `FulfillmentModule` is added to the imports of [`seed.module.ts`](../../../apps/api/src/seed/seed.module.ts).

**Lesson.** When the seed starts using a new module's service, add that module to `SeedModule`.

## 2026-11-30 · PostgreSQL 17 has no `uuidv7()` for the backfill (FUL-01)

**Symptom.** The migration needed a primary key for one shipment per existing order, and `uuidv7()` does not exist in PostgreSQL 17.

**Cause.** Primary keys are UUIDv7 generated in the app; the database has no such function before version 18.

**Fix.** [`0023_shipments.sql`](../../../apps/api/drizzle/0023_shipments.sql) reuses the order's id as the shipment id. It is a valid UUIDv7 matching the order's placement time, and each order has one shipment anyway.

**Lesson.** A SQL backfill that needs new keys can reuse the key of a one-to-one parent row instead of generating one.
