---
title: Stock counts
module: inventory
kind: reference
audience: [developer]
---

# Stock counts

Issue: [#46](https://github.com/DevAgassi/flower-network/issues/46). A stock count (inventory) is the document that brings a location's stock back to what is really on the shelf. Staff list the variants they counted as a **draft**, then **post** it. Posting writes one `count_adjustment` movement per line that differs, through the [stock ledger](ledger.md), and records what the shortage and the found pieces are worth. It is the only document that may add pieces that were never received.

## Data

**`stock_counts`** — `id` (UUIDv7), `number`, `status`, `location_id`, `note`, `counted_at`, `shortage_cost`, `surplus_cost`, `created_by`, `posted_by`, `posted_at`, `cancelled_at`, `created_at`, `updated_at`.

- `number` is an identity column (`generated always`, unique). The API shows it as `SC-<n>` ([database conventions](../platform/database.md#conventions)). Numbers may have gaps.
- `status`: `draft`, `posted`, `cancelled`.
- `counted_at` is when the lines were last saved, the moment the expected quantities were taken (see [Expected quantity](#expected-quantity)).
- `note` is optional, 1…2000 characters after trimming.
- `shortage_cost` and `surplus_cost` (minor units, `bigint`, `>= 0`) are null until posted: the value of the missing pieces and of the found ones.
- CHECKs: costs `>= 0`; both costs and `posted_at` are set exactly when `status = posted`, `posted_by` exactly when `posted_at` is set; `cancelled_at` is set exactly when `status = cancelled`.
- Indexes `(location_id, id)`, `(status, id)` serve the list filters.

**`stock_count_items`** — `id`, `count_id`, `position`, `variant_id`, `expected_qty`, `counted_qty`, `reason`, `movement_id` (null until posting and for lines without a difference, unique), `cost` (minor units, null until posted).

- One line per variant: unique `(count_id, variant_id)`.
- CHECKs: `expected_qty >= 0`, `counted_qty >= 0`, `cost >= 0`.
- `reason` is optional free text (up to 500 characters), copied to `stock_movements.reason`. There is no reason enum: the cause of a difference is usually unknown.
- `count_id` cascades on delete; only draft lines are ever replaced.

Schema: [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts), migration `0014_inventory_stock_counts.sql`.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: POST /stock-counts
  draft --> draft: PATCH
  draft --> posted: post
  draft --> cancelled: cancel
```

- A **posted** count is final: it cannot be changed or cancelled (`409`). A mistake is fixed by a new count.
- A **cancelled** count cannot be posted or changed (`409`).
- A draft moves no stock.

## Expected quantity

Every save of the lines (create, or a change that sends `items` or moves the count to another location) reads the current `physical_qty` of each listed variant at the location into `expected_qty` (0 when the location never held it) and sets `counted_at`. A change of the note alone keeps both.

Posting does **not** overwrite stock with `counted_qty`. It applies the **difference** `counted_qty - expected_qty` to the stock as it is at posting. A sale, write-off or transfer made between the save and the posting is therefore kept:

| Step                                | Stock |
| ----------------------------------- | ----- |
| Draft saved: expected 10, counted 8 | 10    |
| A write-off of 2 is posted          | 8     |
| The count is posted: difference −2  | 6     |

Overwriting would have set 8 and silently undone the write-off. The price: a draft left open for days still applies the difference found back then, so staff should post a count soon after counting (`counted_at` shows its age).

The count is **partial**: only listed variants are touched. A variant on the shelf but missing from the document keeps its stock. A screen can prefill the lines from [`GET /locations/:locationId/stock`](ledger.md#read-api).

## Posting

One transaction:

1. Lock the count row `FOR UPDATE`; `404` when missing.
2. Check access and status.
3. Run the validation again.
4. For the lines with a positive difference, look up the [cost of found pieces](#cost-of-found-pieces).
5. Call `StockLedger.applyMovements` once with `source = stock_count/<id>`: per line with a difference, in position order, `type: count_adjustment`, `qty: counted - expected`, `reason`; a positive line carries `batch: { unitCost, receivedAt }`. Lines without a difference write nothing; when no line differs, the ledger is not called at all.
6. Per line save `movement_id` and `cost`; set `status = posted`, `posted_at`, `posted_by`, `shortage_cost` and `surplus_cost`.

- A **shortage** (negative difference) consumes batches FIFO, oldest first: a count does not know which batch the pieces came from. Its cost is the sum of `qty × unit_cost` of the consumed shares.
- When the stock at posting is too low for a shortage (the pieces were sold meanwhile), the ledger answers `409 insufficient_stock` and nothing is written; staff recount and save again.
- A **surplus** (positive difference) creates one batch; its cost is `qty × unit_cost`.

### Cost of found pieces

Found pieces are treated as part of the **latest known batch** of the variant: the new batch takes that batch's `unit_cost` and `received_at`.

1. The latest batch of the variant at this location, open or closed, by `(received_at, id)`.
2. Otherwise the latest batch of the variant anywhere in the network.
3. Otherwise `unit_cost = 0` and `received_at` = now.

Found pieces most likely belong to a recent delivery that was miscounted. A cost of 0 would understate the value of the stock, and a fresh date would make old flowers look new and skew FIFO and age analytics. The index `stock_batches_location_variant_received_idx` serves step 1.

### Idempotency

Posting a posted count answers `200` with the same document and writes nothing. The draft id is the idempotency key ([CLAUDE.md](../../../CLAUDE.md)), so two parallel posts write the movements once. Cancelling a cancelled count is also a `200` no-op.

## Validation

Checked at create, at every change and again at posting. A failure is `400`.

- The location is active (`LocationsService.assertActive`); the user has access to it (`assertLocationAccess`, `403`).
- Every variant exists. Soft-deleted variants are allowed: withdrawn goods still sit on the shelf. The error lists unknown ids.
- The body: 1…1000 lines, `countedQty` 0…1 000 000, each variant at most once.

Error order: `404` → `403` → `409` (status) → `400` (validation) → `409` (stock).

## API

| Endpoint                                               | Permission        | Response                                                                   |
| ------------------------------------------------------ | ----------------- | -------------------------------------------------------------------------- |
| `GET /stock-counts?status=&locationId=&limit=&cursor=` | `inventory:read`  | `200 StockCountPage`; `400`, `403`                                         |
| `GET /stock-counts/:id`                                | `inventory:read`  | `200 StockCount` with lines; `400`, `403`, `404`                           |
| `POST /stock-counts`                                   | `inventory:count` | `201` draft; `400`, `403`                                                  |
| `PATCH /stock-counts/:id`                              | `inventory:count` | `200`; `400`, `403`, `404`, `409` not a draft                              |
| `POST /stock-counts/:id/post`                          | `inventory:count` | `200` posted; `400`, `403`, `404`, `409` cancelled or `insufficient_stock` |
| `POST /stock-counts/:id/cancel`                        | `inventory:count` | `200` cancelled (also when already cancelled); `403`, `404`, `409` posted  |

All routes also answer `401` without a session. Owner, admin and florist hold `inventory:count` ([roles](../identity/roles.md#permission-matrix)); couriers get `403`.

- **List:** cursor pagination, newest first. Items carry no lines, only `itemCount` and the costs. A user who does not work at every location sees only their own locations; asking for another one is `403`.
- **Create:** `locationId` and `items` are required, `note` is optional. A line is `{ variantId, countedQty, reason? }`.
- **Change:** any field may be sent; `null` clears `note`; `items` replaces the whole list; an empty body is `400`.
- **Response:** `id`, `number` (`SC-<n>`), `status`, `locationId`, `note`, `countedAt`, `shortageCost`, `surplusCost`, `createdBy`, `postedBy`, `postedAt`, `cancelledAt`, timestamps, and `items`: `id`, `variantId`, `sku`, `productName`, `expectedQty`, `countedQty`, `differenceQty`, `reason`, `movementId`, `cost`, `batches` (`{ batchId, qty, receivedAt, unitCost }`: the consumed shares of a shortage or the created batch of a surplus, empty in a draft). Money is a string of minor units.

```json
{
  "locationId": "<location id>",
  "note": "Monday count, cold room",
  "items": [
    { "variantId": "<variant id>", "countedQty": 48 },
    { "variantId": "<variant id>", "countedQty": 0, "reason": "Not found" }
  ]
}
```

### Costs visibility

`shortageCost`, `surplusCost`, line `cost` and share `unitCost` are `null` unless the caller has `inventory:costs` (owner, admin). A florist counts without seeing purchase prices; `expectedQty` stays visible.

## Decisions

- **Delta, not overwrite** ([above](#expected-quantity)).
- **Found pieces take the latest batch's cost and date** ([above](#cost-of-found-pieces)).
- **Shortage is FIFO**, no batch pinning on count lines.
- **Partial counts only.** A full count that zeroes unlisted variants is too dangerous for a first version.
- **Florists count and post themselves**, like write-offs: counting is daily shop work. Approval or limits can come later if adjustments need control.
- **Archived locations are refused**, as for receipts and write-offs.
- **Logs carry ids and numbers only** (`SC-<n>`), never notes or reasons.
- **No outbox event and no metrics yet:** there is no consumer.

## Not done yet

- POS screens. The admin screen is done (ADM-06, [guide](guides/counts.md)).
- Full counts, blind counts (hide `expected_qty` from the counter), counting by batch.
- Approval workflow, per-role limits, reversing a posted count.
