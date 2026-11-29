---
title: Stock batches
module: inventory
kind: reference
audience: [developer]
---

# Stock batches

Issue: [#42](https://github.com/DevAgassi/flower-network/issues/42). Batches answer two questions the ledger cannot: how old is the stock, and what did it cost. They are written by [`StockLedger.applyMovements`](ledger.md#applymovements) in the same transaction as the movement.

## Data

**`stock_batches`** — one row per incoming movement: `id` (UUIDv7), `location_id`, `variant_id`, `movement_id` (unique, foreign key to the incoming movement that created the batch), `received_at`, `qty_received`, `qty_remaining`, `unit_cost`, `created_at`.

- `received_at` is when the pieces first arrived **in the network**. It is the FIFO key and the age of the flowers. A transfer keeps the sender's date, so moving stock does not make it look fresh.
- `unit_cost` is `bigint` minor units, `>= 0`.
- CHECK: `qty_received > 0`, `0 <= qty_remaining <= qty_received`.
- A full index `(location_id, variant_id, received_at, id)` finds the latest batch of a variant at a location, closed ones included ([stock counts](counts.md#cost-of-found-pieces)).
- Partial indexes `WHERE qty_remaining > 0`: `(location_id, variant_id, received_at, id)` for FIFO consumption and `(location_id, received_at, id)` for the read API. Closed batches stay in the table but out of the indexes.

**`stock_batch_consumptions`** — which batch gave how many pieces to which outgoing movement: `movement_id`, `batch_id`, `qty > 0`. Unique `(movement_id, batch_id)`. Immutable, like the ledger.

Schema: [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts).

### Invariants

For every `(location, variant)`:

- the sum of `qty_remaining` of open batches equals `location_stocks.physical_qty`;
- `qty_remaining = qty_received - sum(consumptions of the batch)`.

## FIFO rules

The planner is [`batch-plan.ts`](../../../apps/api/src/inventory/batch-plan.ts) (pure, unit-tested); the service reads and writes the rows.

- A line that adds stock (`receipt` — [goods receipts](../procurement/goods-receipts.md) pass the line's unit cost and the receipt's `received_at` — `return`, `transfer_in`, `assembly_produce`, a positive `count_adjustment` — [stock counts](counts.md#cost-of-found-pieces) pass the unit cost and `received_at` of the variant's latest batch) creates exactly one batch.
- A line that removes stock takes pieces from open batches ordered by `(received_at, id)`, writing one consumption per batch it touched.
- Lines are processed **in the given order**, so one document may add and consume in a single call. A newly created batch with an older `received_at` is consumed before younger ones.
- Any removing movement is FIFO by default: sales, write-offs, `transfer_out`, `transfer_loss`, `assembly_consume`, a negative `count_adjustment`. A removing line may name a batch instead (next point).
- **Batch choice:** a removing line may carry `batchId`; the pieces then come from that batch only, wherever it sits in the queue ([write-offs](write-offs.md#batch-choice) use it for a damaged fresh delivery). Before any line runs, every pinned batch is checked: it must be open, of the line's location and variant, and hold enough pieces (requests for one batch are summed). Otherwise `409`, nothing written, every short batch listed once:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Insufficient stock in batch",
  "code": "insufficient_batch_stock",
  "items": [{ "batchId": "…", "available": 2, "requested": 5 }]
}
```

- **Batch created by the same call:** a removing line may carry `fromLine`, the index of an **earlier adding line** of the same call (same location and variant); the pieces then come from the batch that line created, wherever it sits in the queue. It cannot be combined with `batchId`, and an adding line must not carry it. A bad index, or a batch holding too few pieces, is a bug of the caller: a plain `Error` (`500`). [Transfers](transfers.md) use it: a lost piece is taken from the batch its own `transfer_in` just created, never from the receiver's older stock.
- **Cost from earlier lines:** an adding line may carry `batch.costOfLines` instead of `unitCost`: the indexes of earlier **removing** lines of the same call, of any location and variant, distinct and at least one. The batch `unit_cost` is the cost of the pieces those lines took (sum of `qty × unit_cost` of their shares) divided by this line's `qty`, rounded half up (`unitCostOf` in `batch-plan.ts`). Both `unitCost` and `costOfLines`, a bad index or an empty list is a bug of the caller: a plain `Error` (`500`). [Assemblies](assemblies.md#cost-of-a-bouquet) use it: a bouquet costs what its flowers cost.
- **Order of lines:** callers pass pinned lines before FIFO lines, or a FIFO line of the same key may eat the chosen batch. If it did, `planBatches` throws a plain `Error` (`500`). `batchId` on an adding line, and pinning a batch created by the same call, are bugs of the caller too (plain `Error` / `insufficient_batch_stock`).

## `applyMovements` and batches

- An adding line **must** carry `batch: { unitCost: bigint, receivedAt?: Date }` or `batch: { costOfLines: number[], receivedAt?: Date }` (exactly one of the two); `receivedAt` defaults to now. A removing line **must not** carry `batch`. A violation is a bug of the calling document: a plain `Error`, so `500`.
- Batches have no locks of their own. They are read and written only under the `location_stocks` row lock taken by `lockStocks` ([Locking](ledger.md#locking)).
- Before planning, the open batches of every locked key are summed and compared with `physical_qty`. A mismatch throws `Error('stock batches out of sync …')` (`500`) instead of consuming from a wrong base.
- A shortage is still `409 insufficient_stock` and writes nothing.
- The result is `AppliedMovement[]`: the inserted movement plus `batches: { batchId, qty, unitCost, receivedAt }[]`. For an incoming line it is the one created batch; for an outgoing line, the consumed shares. Callers use it to sum the cost ([assemblies](assemblies.md)) and snapshot the cost of a sold item (ORD-01).

No backfill migration: INV-01 had no write path, so no stock exists without batches. No outbox event and no metrics, for the same reasons as the ledger.

## Read API

`GET /locations/:locationId/stock/batches?variantId=&cursor=&limit=` — open batches only, in FIFO order `(received_at, id)`.

- Permissions: `inventory:read` and access to the location ([roles](../identity/roles.md)); `403` comes before `404`. Answers `200`, `400`, `401`, `403`, `404`.
- Item: `id`, `variantId`, `sku`, `productName`, `receivedAt`, `qtyReceived`, `qtyRemaining`, `unitCost`, `source { type, id }` (that of the incoming movement). SKU and product name come from `CatalogService.variantSummaries`.
- `unitCost` is `null` unless the caller has `inventory:costs` (owner and admin; not florist, not courier). It is a [`MoneyAmount`](../platform/api-contract.md#money): a string of minor units.
- Cursor pagination, `cursor` is the id of the last batch. Its position is looked up without the `qty_remaining > 0` filter, so a batch that closed between two pages does not break the next request.

Contract: [`inventory.contract.ts`](../../../apps/api/src/inventory/inventory.contract.ts).

## Not done yet

- Batch shares in the movements list.
- Expiry dates. The batches tab of the stock screen exists ([guide](guides/stock.md)).
- Reconciliation (INV-08) will also check batches against `physical_qty`.
