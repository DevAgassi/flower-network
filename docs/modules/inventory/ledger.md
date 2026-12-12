---
title: Stock ledger
module: inventory
kind: reference
audience: [developer]
---

# Stock ledger

Issue: [#41](https://github.com/DevAgassi/flower-network/issues/41). Batches added by INV-02: [Stock batches](batches.md).

## Data

**`location_stocks`** — one row per `(location_id, variant_id)` (unique): `id` (UUIDv7), `physical_qty`, `reserved_qty`, `created_at`, `updated_at`. Quantities are whole pieces (`integer`). Available = `physical_qty - reserved_qty`.

- CHECK: `physical_qty >= 0`, `reserved_qty >= 0`. `reserved_qty <= physical_qty` is not enforced: a write-off may drop physical stock below active reservations.
- Rows are never deleted and have no `deleted_at`: a zero row is harmless.
- `physical_qty` changes only through `StockLedger`; `reserved_qty` is written by [reservations](reservations.md) (ORD-03).

**`stock_movements`** — the ledger, immutable (never updated or deleted): `id` (UUIDv7), `location_id`, `variant_id`, `type`, `qty` (signed, never 0), `qty_after` (physical quantity right after the movement), `source_type`, `source_id`, `reason` (up to 500 characters, optional), `user_id` (null for system jobs), `created_at`.

- CHECK: `qty_after >= 0`, and the sign of `qty` follows the type.
- `source_id` has no foreign key: it points to different document tables, and each document feature checks its own ids. Documents so far: the [goods receipt](../procurement/goods-receipts.md) (`goods_receipt`) the [write-off](write-offs.md) (`write_off`), the [stock transfer](transfers.md) (`stock_transfer`) and the [stock count](counts.md) (`stock_count`) and the [assembly](assemblies.md) (`assembly`), and the [return](../orders/returns.md) (`return`: a `return` movement and, for a thrown-away piece, a `write_off` movement from the batch it created).
- No uniqueness on `(source, variant)`: one document may hold the same variant twice.

### Movement types

| Type               | Sign          | Allowed `source_type` |
| ------------------ | ------------- | --------------------- |
| `receipt`          | in (`> 0`)    | `goods_receipt`       |
| `return`           | in            | `return`              |
| `transfer_in`      | in            | `stock_transfer`      |
| `assembly_produce` | in            | `assembly`            |
| `sale_online`      | out (`< 0`)   | `order`               |
| `sale_pos`         | out           | `order`               |
| `write_off`        | out           | `write_off`, `return` |
| `transfer_out`     | out           | `stock_transfer`      |
| `transfer_loss`    | out           | `stock_transfer`      |
| `assembly_consume` | out           | `assembly`            |
| `count_adjustment` | either, `≠ 0` | `stock_count`         |

The sign is checked in code and by a database CHECK; the type and source pairing only in code ([`stock-plan.ts`](../../../apps/api/src/inventory/stock-plan.ts), `SOURCES`).

## `applyMovements`

`StockLedger.applyMovements(tx, source, userId, lines)` in [`stock-ledger.service.ts`](../../../apps/api/src/inventory/stock-ledger.service.ts). `source` is `{ type, id }` of the document; a line is `{ locationId, variantId, type, qty, reason?, batch?, batchId?, fromLine? }`. A line that adds stock must carry `batch: { unitCost | costOfLines, receivedAt? }` (`costOfLines` derives the unit cost from earlier removing lines of the same call, see [Stock batches](batches.md#fifo-rules); [assemblies](assemblies.md#cost-of-a-bouquet) use it), a removing line must not; a removing line may carry `batchId` to take the pieces from one batch instead of FIFO (an adding line must not); a removing line may instead carry `fromLine`, the index of an earlier adding line of the same call, to take the pieces from the batch that line created ([transfers](transfers.md) use it for lost pieces); the call creates and consumes batches FIFO ([Stock batches](batches.md#applymovements-and-batches)). It returns the inserted `stock_movements` rows, each with the `batches` it created or consumed.

- **One call per transaction**, with all lines of the document. A second call could lock rows out of the global order.
- It runs inside the document's own transaction: stock, ledger and document commit or roll back together.
- Lines are applied **in the given order**; every intermediate `qty_after` must be `>= 0`. A document that moves stock out and back in orders its lines itself.
- Invalid input (no lines, `qty` not a non-zero integer, wrong sign for the type, a type from a foreign source type) is a bug of the calling document: a plain `Error`, so `500`.
- The caller checks its own ids first (active location, sellable variant — whatever its document needs). An unknown id fails on a foreign key (`500`); a soft-deleted variant is accepted, since returns and counts of withdrawn goods are legitimate.
- A shortage answers `409` and writes nothing:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Insufficient stock",
  "code": "insufficient_stock",
  "items": [
    { "locationId": "…", "variantId": "…", "available": 2, "requested": 5 }
  ]
}
```

`items` lists every short location and variant once. A resulting quantity above the `integer` limit is also `409` (`Stock quantity is too large`).

### Locking

`lockStocks(tx, keys)` creates missing `location_stocks` rows (`INSERT … ON CONFLICT DO NOTHING`) and locks them `FOR UPDATE` in the order `(location_id, variant_id)`. Every writer of `location_stocks` takes its locks through it, so two documents touching the same items in opposite order do not deadlock, and a sale racing another sale waits and then sees the real balance. [Reservations](reservations.md) use the same helper. It must be the first and only lock on `location_stocks` in its transaction, taken with all keys at once: locking more rows later breaks the order and can deadlock.

## Read API

Both endpoints need `inventory:read` and access to the location ([roles](../identity/roles.md)): owner and admin see every location, a florist only their own. A florist asking for another location gets `403` before the location is looked up, so ids cannot be probed. An archived location stays readable.

| Endpoint                                                | Response                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /locations/:locationId/stock`                      | `200` page of stock: variant, SKU, product, `physicalQty`, `reservedQty`, `availableQty` |
| `GET /locations/:locationId/stock/movements?variantId=` | `200` page of the ledger, newest first                                                   |

Both answer `400`, `401`, `403`, `404` (unknown location). Both use cursor pagination (`limit`, `cursor`); the stock list is ordered by `variantId` (its cursor is the last `variantId`; the unique index `(location_id, variant_id)` serves it), the ledger by `id` descending (UUIDv7 made by the API, so newest first; with several API instances, clock skew can reorder movements a few milliseconds apart). `availableQty` is never below 0. SKU and product name come from `CatalogService.variantSummaries` (one batch call per page, includes soft-deleted variants); inventory never reads catalog tables. Contract: [`inventory.contract.ts`](../../../apps/api/src/inventory/inventory.contract.ts).

## Not done yet

- No write endpoint; tests and the seed generator (PLT-08) call the service.
- No outbox event: there is no consumer yet. INV-07 ([availability](availability.md)) is a pull API and adds none; the first consumer adds `inventory.stock_changed`.
- No reconciliation. Planned: INV-08 ([#79](https://github.com/DevAgassi/flower-network/issues/79)), nightly check of `location_stocks` against the ledger. `return` movements are done (ORD-04, [Returns](../orders/returns.md#decisions-per-item)). Reservations: [Reservations](reservations.md). Batches and FIFO: [Stock batches](batches.md).
- No metrics: a counter inside the caller's transaction would count rolled-back movements.
