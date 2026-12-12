---
title: Write-offs
module: inventory
kind: reference
audience: [developer]
---

# Write-offs

Issue: [#44](https://github.com/DevAgassi/flower-network/issues/44). A write-off is the document that takes unsellable pieces off a location's stock, with a reason. Staff enter it as a **draft**, then **post** it. Posting writes one `write_off` movement per line through the [stock ledger](ledger.md) and records what the loss cost.

## Data

**`write_offs`** — `id` (UUIDv7), `number`, `status`, `location_id`, `note`, `total_cost`, `created_by`, `posted_by`, `posted_at`, `cancelled_at`, `created_at`, `updated_at`.

- `number` is an identity column (`generated always`, unique). The API shows it as `WO-<n>` ([database conventions](../platform/database.md#conventions)). Numbers may have gaps.
- `status`: `draft`, `posted`, `cancelled`.
- `note` is optional, 1…2000 characters after trimming; required when any line has reason `other`.
- `total_cost` (minor units, `bigint`) is null until posted, then the sum of the line costs.
- CHECKs: `total_cost >= 0`; `total_cost` and `posted_at` are set exactly when `status = posted`, `posted_by` exactly when `posted_at` is set; `cancelled_at` is set exactly when `status = cancelled`.
- Indexes `(location_id, id)`, `(status, id)` serve the list filters.

**`write_off_items`** — `id`, `write_off_id`, `position`, `variant_id`, `qty`, `reason`, `batch_id` (null = FIFO), `movement_id` (null until posting, unique), `cost` (minor units, null until posted).

- CHECKs: `qty > 0`, `cost >= 0`. No uniqueness on the variant: one document may hold 5 wilted and 2 damaged pieces of the same rose.
- `write_off_id` cascades on delete; only draft lines are ever replaced.

Schema: [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts), migration `0012_inventory_write_offs.sql`.

### Reasons

The reason is per line (enum `write_off_reason`) and is copied to `stock_movements.reason`, so the movements list shows it.

| Reason            | Meaning                                                |
| ----------------- | ------------------------------------------------------ |
| `wilted`          | Natural spoilage: the flowers aged out                 |
| `damaged`         | Broken or crushed in the shop, in transit or by a user |
| `supplier_defect` | Arrived unfit; for claims against the supplier         |
| `lost`            | Missing pieces: theft, unexplained shortage            |
| `internal_use`    | Display, samples, gifts, staff use                     |
| `other`           | Anything else; the document `note` is required         |

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: POST /write-offs
  draft --> draft: PATCH
  draft --> posted: post
  draft --> cancelled: cancel
```

- A **posted** write-off is final: it cannot be changed or cancelled (`409`).
- A **cancelled** write-off cannot be posted or changed (`409`).
- Creating a draft moves no stock.

## Validation

Checked at create, at every change and again at posting. A failure is `400`.

- The location is active (`LocationsService.assertActive`); the user has access to it (`assertLocationAccess`, `403`).
- Every variant exists. Soft-deleted variants are allowed: withdrawn goods are exactly what gets written off. The error lists unknown ids.
- A `batchId` belongs to the line's location and variant and is open (`qty_remaining > 0`).
- Reason `other` on any line needs a non-blank `note`. The rule is checked **in the service**, not in the contract, because the note may come from the stored draft: a PATCH that sets `note` to `null` (or changes a line to `other`) fails with `400` when the rule no longer holds.
- The body: 1…500 lines, `qty` 1…1 000 000, the same `(variantId, batchId, reason)` at most once.
- Stock is **not** checked on a draft; posting answers `409` from the ledger.

Inside a transaction the checks run on the transaction's connection, so a locked write-off never waits for a second pool connection.

Error order: `404` → `403` → `409` (status) → `400` (validation) → `409` (stock).

## Batch choice

A line may name `batchId`; the pieces are then taken from that batch only, not FIFO. This covers a damaged fresh delivery or a supplier defect without consuming the oldest batch, which would skew the age and cost analytics. Without `batchId` the line is FIFO. The planner rules: [Stock batches](batches.md#fifo-rules).

- At posting, pinned lines go to `applyMovements` **before** FIFO lines (`ledgerOrder`), so a FIFO line of the same variant cannot eat the chosen batch. Movement ids are mapped back to the lines.
- A batch that holds too few pieces at posting (sold or written off since the draft) answers `409 insufficient_batch_stock`. A batch that closed completely is already a `400` from the validation.
- A batch created by the same document cannot be pinned: only batches open before the call count. A write-off adds no stock, so this matters only for callers that mix adding and removing lines in one `applyMovements` call.

## Posting

One transaction:

1. Lock the write-off row `FOR UPDATE`; `404` when missing.
2. Check access and status.
3. Run the validation again.
4. Call `StockLedger.applyMovements` once with `source = write_off/<id>`: per line, `type: write_off`, `qty: -qty`, `reason` and `batchId`, pinned lines first.
5. Per line save `movement_id` and `cost`, the sum of `qty × unit_cost` of the consumed batch shares; set `status = posted`, `posted_at`, `posted_by` and `total_cost`, the sum of the line costs.

Changes and cancellation take the same row lock, so they never interleave with a posting. The cost is computed at posting, not in the draft: it depends on which batches are open at that moment.

### Idempotency

Posting a posted write-off answers `200` with the same document and writes nothing. The draft id is the idempotency key ([CLAUDE.md](../../../CLAUDE.md)), so no `Idempotency-Key` header is needed, and two parallel posts write the movements once. **Cancelling a cancelled write-off is also a `200` no-op.** A duplicate draft is harmless: it moves no stock.

## API

| Endpoint                                             | Permission            | Response                                                                                   |
| ---------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------ |
| `GET /write-offs?status=&locationId=&limit=&cursor=` | `inventory:read`      | `200 WriteOffPage`; `400`, `403`                                                           |
| `GET /write-offs/:id`                                | `inventory:read`      | `200 WriteOff` with lines; `400`, `403`, `404`                                             |
| `POST /write-offs`                                   | `inventory:write_off` | `201` draft; `400`, `403`                                                                  |
| `PATCH /write-offs/:id`                              | `inventory:write_off` | `200`; `400`, `403`, `404`, `409` not a draft                                              |
| `POST /write-offs/:id/post`                          | `inventory:write_off` | `200` posted; `400`, `403`, `404`, `409` cancelled, `insufficient_stock` or batch shortage |
| `POST /write-offs/:id/cancel`                        | `inventory:write_off` | `200` cancelled (also when already cancelled); `403`, `404`, `409` posted                  |

All routes also answer `401` without a session. Owner, admin and florist hold `inventory:write_off` ([roles](../identity/roles.md#permission-matrix)); couriers get `403`.

- **List:** cursor pagination, newest first ([API contract](../platform/api-contract.md#pagination)). Items carry no lines, only `itemCount` and `totalCost`. A user who does not work at every location sees only their own locations; asking for another one is `403`.
- **Create:** `locationId` and `items` are required, `note` is optional. A line is `{ variantId, qty, reason, batchId? }`.
- **Change:** any field may be sent; `null` clears `note`; `items` replaces the whole list; an empty body is `400`.
- **Response:** `id`, `number` (`WO-<n>`), `status`, `locationId`, `note`, `totalCost`, `createdBy`, `postedBy`, `postedAt`, `cancelledAt`, timestamps, and `items`: `id`, `variantId`, `sku`, `productName`, `qty`, `reason`, `batchId`, `movementId`, `cost`, `batches` (`{ batchId, qty, receivedAt, unitCost }` consumed shares, empty in a draft). Money is a string of minor units.

```json
{
  "locationId": "<location id>",
  "note": "Evening clean-up",
  "items": [
    { "variantId": "<variant id>", "qty": 5, "reason": "wilted" },
    {
      "variantId": "<variant id>",
      "qty": 2,
      "reason": "damaged",
      "batchId": "<batch id>"
    }
  ]
}
```

### Costs visibility

`totalCost`, line `cost` and share `unitCost` are `null` unless the caller has `inventory:costs` (owner, admin). A florist writes off without seeing purchase prices.

## Decisions

- **Draft, then post**, as for receipts: the draft id gives idempotency, and a screen may create and post in two calls.
- **Florists write off and post themselves.** Spoilage is daily shop work; an approval step would stall it. Approval or limits can come later if losses need control.
- **Reason per line, fixed enum.** Analytics group by reason; free text only through `other` and the note. One document may mix reasons.
- **Optional batch choice, FIFO by default.** Keeps age and loss cost honest; implemented in the ledger, so INV-05 and ORD-04 can reuse it.
- **Archived locations are refused**, as for receipts.
- **Logs carry ids and numbers only** (`WO-<n>`), never notes.
- **No outbox event and no metrics yet:** there is no consumer (ANL-01 reads tables).

## Not done yet

- POS screens. The admin screen is done (ADM-07, [guide](guides/write-offs.md)).
- Reversing a posted write-off, approval workflow, per-role limits.
- Photos of spoiled flowers; automatic write-offs of expired batches.
- Write-offs from returns are done: a `write_off` item of a [return](../orders/returns.md#decisions-per-item) posts a `write_off` movement with `source = return` itself, not a write-off document.
- Waste analytics (ANL-01).
