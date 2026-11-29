---
title: Stock transfers
module: inventory
kind: reference
audience: [developer]
---

# Stock transfers

Issue: [#45](https://github.com/DevAgassi/flower-network/issues/45). A transfer moves pieces from one location (the **sender**) to another (the **receiver**), for example from the warehouse to a shop. Staff enter a **draft**, the sender **ships** it, the receiver **receives** it with a count. Stock moves through the [stock ledger](ledger.md) and keeps its age and cost through [batches](batches.md): the receiver's batches mirror the shipped ones. A shortfall is booked as a loss that the owner or an admin reviews.

## Data

**`stock_transfers`** — `id` (UUIDv7), `number`, `status`, `from_location_id`, `to_location_id`, `note`, `loss_cost`, `created_by`, `shipped_by`, `shipped_at`, `received_by`, `received_at`, `closed_by`, `closed_at`, `close_note`, `cancelled_at`, `created_at`, `updated_at`.

- `number` is an identity column (`generated always`, unique). The API shows it as `TR-<n>`. Numbers may have gaps.
- `status`: `draft`, `shipped`, `received`, `closed`, `cancelled`.
- `note` and `close_note` are optional, 1…2000 characters after trimming.
- `loss_cost` (minor units, `bigint`) is null until received, then the sum of the line loss costs (0 when nothing is missing).
- CHECKs: sender and receiver differ; `loss_cost >= 0`; `shipped_at` is set exactly when the status is `shipped`, `received` or `closed`; `received_at` exactly for `received` and `closed`; `closed_at` exactly for `closed`; `cancelled_at` exactly for `cancelled`; each `*_by` is set exactly when its `*_at` is; `loss_cost` is set exactly when `received_at` is.
- Indexes `(from_location_id, id)`, `(to_location_id, id)`, `(status, id)` serve the list filters.

**`stock_transfer_items`** — `id`, `transfer_id`, `position`, `variant_id`, `qty_sent`, `qty_received` (null until received), `out_movement_id` (the `transfer_out` movement, null until shipped, unique), `loss_cost` (null until received).

- CHECKs: `qty_sent > 0`, `0 <= qty_received <= qty_sent`, `loss_cost >= 0`.
- **One line per variant**: unique `(transfer_id, variant_id)`. There is no reason to split a variant, and receiving by `variantId` stays unambiguous.
- `transfer_id` cascades on delete; only draft lines are ever replaced.

Schema: [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts), migration `0013_inventory_stock_transfers.sql`.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: POST /stock-transfers
  draft --> draft: PATCH
  draft --> cancelled: cancel
  draft --> shipped: ship
  shipped --> closed: receive, nothing missing
  shipped --> received: receive with a shortfall
  received --> closed: close
```

- A complete receipt goes `shipped → closed` directly. A shortfall leaves the transfer `received`: the **review queue** is `GET /stock-transfers?status=received`.
- `status=shipped` lists the goods **in transit**.
- **In transit** means shipped and not received. The pieces are in no location's `physical_qty`, so neither location can sell them.
- Only a draft can be changed or cancelled. A shipped transfer cannot be cancelled; sending goods back is a new transfer in the other direction.
- Creating a draft moves no stock.

## Validation

Checked at create, at every change and again at shipping. A failure is `400`.

- The sender and the receiver are different, and both are active (`LocationsService.assertActive`). Archived locations are refused at both ends.
- Every variant exists. Soft-deleted variants are allowed: withdrawn goods can still be moved. The error lists unknown ids.
- The body: 1…500 lines, `qty` 1…1 000 000, a variant at most once.
- Stock is **not** checked on a draft; shipping answers `409` from the ledger.

Inside a transaction the checks run on the transaction's connection, so a locked transfer never waits for a second pool connection.

Error order: `404` → `403` → `409` (status) → `400` (validation) → `409` (stock).

## Shipping

One transaction:

1. Lock the transfer row `FOR UPDATE`; `404` when missing.
2. Check access to the sender and the status.
3. Run the validation again.
4. Call `StockLedger.applyMovements` once with `source = stock_transfer/<id>`: per line, `type: transfer_out`, `qty: -qtySent`, FIFO.
5. Save each line's `out_movement_id`; set `status = shipped`, `shipped_at`, `shipped_by`.

The ledger records the consumed batch shares (batch, qty, unit cost, `received_at`); they are what is in the van and are shown as `batches` on the line. Not enough stock at the sender is `409 insufficient_stock` and nothing is written.

## Receiving

The body lists **every line's `variantId` exactly once** with `qtyReceived`, `0 ≤ qtyReceived ≤ qtySent`. A missing or unknown variant, or more than was sent, is `400` (no surplus: extra pieces mean a counting mistake, fixed by an inventory count, INV-05).

One transaction:

1. Lock the transfer row; check access to the **receiver** and the status.
2. Load the shipped shares of every line ([`batch-shares.ts`](../../../apps/api/src/inventory/batch-shares.ts)).
3. Plan the ledger lines ([`transfer-lines.ts`](../../../apps/api/src/inventory/transfer-lines.ts), `planReceive`, pure and unit-tested):
   - per shipped share, one `transfer_in` that **mirrors** it: same `unit_cost`, same `received_at`, so age and cost survive the move;
   - the lost pieces (`qtySent − qtyReceived`) are taken from the line's shares **oldest first** as `transfer_loss` at the **receiver**, each pinned with `fromLine` to the batch its own `transfer_in` created ([Stock batches](batches.md#fifo-rules)). The receiver's own older stock is never touched.
4. One `applyMovements` call with `source = stock_transfer/<id>`.
5. Per line save `qty_received` and `loss_cost` (sum of lost `qty × unit_cost`); set `loss_cost` of the document, `received_at`, `received_by`. Status is `closed` (with `closed_at`, `closed_by`) when nothing is missing, otherwise `received`.

Receiving into an archived location is allowed, so goods already on the road never get stuck.

### Worked example

The warehouse ships 50 roses: 20 from a batch of 1 Nov at 30 ₴ and 30 from a batch of 3 Nov at 32 ₴. The shop counts 47.

- The shop gets two batches: 20 @ 30 ₴ dated 1 Nov and 30 @ 32 ₴ dated 3 Nov.
- The 3 lost pieces come from the oldest share: 3 × 30 ₴ = 90 ₴ is the line and document `lossCost`.
- The shop holds 47 roses (17 @ 30 ₴, 30 @ 32 ₴); the transfer is `received` and waits for review.

## Closing

`POST /stock-transfers/:id/close` needs `inventory:transfer_close` (owner, admin) and access to either end; an optional `note` is saved as `closeNote`. Only a `received` transfer can be closed. No stock moves; it is the control point that keeps "lost in transit" from becoming a quiet way to hide shortages.

## Idempotency

The transfer id is the key, so no `Idempotency-Key` header is needed. A repeat answers `200` with the document and writes nothing:

- **ship** on a shipped, received or closed transfer;
- **receive** on a received or closed transfer (the body is ignored);
- **close** on a closed transfer;
- **cancel** on a cancelled transfer.

Parallel requests take the row lock in turn, so the movements are written once.

## API

| Endpoint                                                  | Permission                 | Response                                                                            |
| --------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------- |
| `GET /stock-transfers?status=&locationId=&limit=&cursor=` | `inventory:read`           | `200 StockTransferPage`; `400`, `403`                                               |
| `GET /stock-transfers/:id`                                | `inventory:read`           | `200 StockTransfer` with lines; `400`, `403`, `404`                                 |
| `POST /stock-transfers`                                   | `inventory:transfer`       | `201` draft; `400`, `403`                                                           |
| `PATCH /stock-transfers/:id`                              | `inventory:transfer`       | `200`; `400`, `403`, `404`, `409` not a draft                                       |
| `POST /stock-transfers/:id/ship`                          | `inventory:transfer`       | `200` shipped; `400`, `403`, `404`, `409` cancelled or `insufficient_stock`         |
| `POST /stock-transfers/:id/receive`                       | `inventory:transfer`       | `200` closed or received; `400`, `403`, `404`, `409` draft or cancelled             |
| `POST /stock-transfers/:id/close`                         | `inventory:transfer_close` | `200` closed; `400`, `403`, `404`, `409` not received yet or cancelled              |
| `POST /stock-transfers/:id/cancel`                        | `inventory:transfer`       | `200` cancelled (also when already cancelled); `403`, `404`, `409` shipped or later |

All routes also answer `401` without a session. Owner, admin and florist hold `inventory:transfer`; owner and admin hold `inventory:transfer_close` ([roles](../identity/roles.md#permission-matrix)); couriers get `403`.

### Access

- **Create, change, ship, cancel:** access to the sender. Changing the sender needs access to the new one too.
- **Receive:** access to the receiver.
- **Get, close:** access to either end.
- **List:** cursor pagination, newest first ([API contract](../platform/api-contract.md#pagination)). A user who does not work at every location sees only transfers where they work at the sender or the receiver; the `locationId` filter matches **either end** (asking for a location the user cannot access is `403`). Items carry no lines, only `itemCount` and `lossCost`.

### Bodies and response

- **Create:** `fromLocationId`, `toLocationId` and `items` are required, `note` is optional. A line is `{ variantId, qty }`.
- **Change:** any field may be sent; `null` clears `note`; `items` replaces the whole list; an empty body is `400`.
- **Receive:** `{ items: [{ variantId, qtyReceived }] }`. **Close:** `{ note? }`.
- **Response:** `id`, `number` (`TR-<n>`), `status`, `fromLocationId`, `toLocationId`, `note`, `lossCost`, `createdBy`, `shippedBy`, `shippedAt`, `receivedBy`, `receivedAt`, `closedBy`, `closedAt`, `closeNote`, `cancelledAt`, timestamps, and `items`: `id`, `variantId`, `sku`, `productName`, `qtySent`, `qtyReceived`, `qtyLost`, `lossCost`, `outMovementId`, `batches` (`{ batchId, qty, receivedAt, unitCost }` shipped shares, empty in a draft). Money is a string of minor units.

```json
{
  "fromLocationId": "<warehouse id>",
  "toLocationId": "<shop id>",
  "note": "Morning delivery",
  "items": [{ "variantId": "<variant id>", "qty": 50 }]
}
```

### Costs visibility

`lossCost` (document and line) and share `unitCost` are `null` unless the caller has `inventory:costs` (owner, admin). A florist moves and counts goods without seeing purchase prices.

## Decisions

- **Loss is booked at the receiver**, where it is found, as `transfer_in` of everything shipped then `transfer_loss` of the missing pieces. Stock and batch invariants hold, and the loss cost comes from real batch shares. Reports can attribute it to the route through the document.
- **Lost pieces are the oldest shares of the line** (FIFO). Which physical pieces went missing is unknown; FIFO is the rule used everywhere else.
- **`received` exists only when something is missing.** A complete receipt closes the transfer; owner and admin review only the ones with a loss.
- **FIFO only when shipping**, no batch choice on transfer lines: the oldest flowers should leave first. It can be added later with the INV-03 pinning.
- **One line per variant**, **no surplus**, **no cancelling after shipping** (see above).
- **Archived locations** are refused at create, change and ship; receiving is allowed.
- **Idempotency by document id**, as for receipts and write-offs.
- **Logs carry ids and numbers only** (`TR-<n>`), never notes.
- **No outbox event and no metrics yet:** there is no consumer (ANL-01 reads tables).

## Not done yet

- Admin and POS screens: the admin screen comes with ADM-06 ([#140](https://github.com/DevAgassi/flower-network/issues/140)); POS later.
- Transfer requests from a shop ("please send me 30 roses"), auto-replenishment.
- Partial receiving in several steps, surplus on arrival (INV-05 count), reversing a received transfer.
- Choosing batches when shipping; in-transit quantity in the stock list (INV-07 availability).
- Outbox events and metrics.
