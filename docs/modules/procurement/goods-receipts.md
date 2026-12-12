---
title: Goods receipts
module: procurement
kind: reference
audience: [developer]
---

# Goods receipts

Issue: [#43](https://github.com/DevAgassi/flower-network/issues/43).

A goods receipt is the document that puts flowers on a location's shelf with what they cost. Staff enter it as a **draft**, check it against the delivery, then **post** it. Posting writes one `receipt` movement and one stock batch per line through the [stock ledger](../inventory/ledger.md).

## Data

**`goods_receipts`** — `id` (UUIDv7), `number`, `status`, `location_id`, `supplier_id`, `supplier_document` (supplier's invoice or waybill number, up to 100 characters), `received_at`, `note`, `total_cost`, `created_by`, `posted_by`, `posted_at`, `cancelled_at`, `created_at`, `updated_at`.

- `number` is an identity column (`generated always`, unique). The API shows it as `GR-<n>` ([database conventions](../platform/database.md#conventions)). An identity can skip a value on rollback, so numbers may have gaps.
- `status`: `draft`, `posted`, `cancelled`.
- `received_at` is optional in a draft. It becomes the `received_at` of the batches (the FIFO key); posting fills it with the current time when empty.
- `total_cost` is the sum of `qty × unit_cost` in minor units (`bigint`), recomputed on every write.
- CHECKs: `total_cost >= 0`; `posted_at` is set exactly when `status = posted`, and `posted_by` exactly when `posted_at` is set; `cancelled_at` is set exactly when `status = cancelled`.
- Indexes `(location_id, id)`, `(supplier_id, id)`, `(status, id)` serve the list filters.

**`goods_receipt_items`** — `id`, `receipt_id`, `position` (order on the document), `variant_id`, `qty`, `unit_cost` (minor units), `movement_id` (null until posting, unique).

- CHECKs: `qty > 0`, `unit_cost >= 0`. Unique `(receipt_id, variant_id)`: one line per variant.
- `receipt_id` cascades on delete; only draft lines are ever replaced.

Schema: [`procurement.schema.ts`](../../../apps/api/src/procurement/procurement.schema.ts), migration `0011_procurement_goods_receipts.sql`.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: POST /goods-receipts
  draft --> draft: PATCH
  draft --> posted: post
  draft --> cancelled: cancel
```

- A **posted** receipt is final: it cannot be changed or cancelled (`409`).
- A **cancelled** receipt cannot be posted or changed (`409`).
- Creating a draft moves no stock.

## Validation

Checked at create, at every change and again at posting (the data may have changed since the draft was saved). A failure is `400`.

- The supplier exists and is `active` ([`SuppliersService.assertActive`](suppliers.md#rules)).
- The location is active (`LocationsService.assertActive`) and the user has access to it (`assertLocationAccess`, `403`).
- Every variant can hold stock (`CatalogService.assertStockable`): the variant and its product are not deleted, and the variant is sellable (a master variant only while the product has no other live variants). The error lists the ids.
- `receivedAt` is not in the future.
- The body: 1…500 lines, no duplicate variant, `qty` 1…1 000 000, `unitCost` a non-negative `MoneyAmount` (string of kopecks) of at most 10 000 000 000 (100 million major units of the network currency).

Inside a transaction the checks run on the transaction's connection (the helpers take an optional `db`), so a locked receipt never waits for a second pool connection.

Error order: `404` (no receipt) → `403` (location) → `409` (status) → `400` (validation).

## Posting

One transaction:

1. Lock the receipt row `FOR UPDATE`; `404` when missing.
2. Check access and status.
3. Run the validation again.
4. Call `StockLedger.applyMovements` once with `source = goods_receipt/<id>`: per line, in `position` order, a `receipt` movement with `batch: { unitCost, receivedAt }`.
5. Save `movement_id` on every line; set `status = posted`, `posted_at`, `posted_by`, `received_at`.

Changes and cancellation take the same row lock, so they never interleave with a posting.

### Idempotency

Posting a posted receipt answers `200` with the same document and writes nothing. The draft id is the idempotency key ([CLAUDE.md](../../../CLAUDE.md)), so no `Idempotency-Key` header is needed, and two parallel posts write the movements once. Cancelling a cancelled receipt is also a `200` no-op. A duplicate draft is harmless: it moves no stock and can be cancelled.

## API

| Endpoint                                                             | Permission           | Response                                           |
| -------------------------------------------------------------------- | -------------------- | -------------------------------------------------- |
| `GET /goods-receipts?status=&locationId=&supplierId=&limit=&cursor=` | `procurement:read`   | `200 GoodsReceiptPage`; `400`, `403`               |
| `GET /goods-receipts/:id`                                            | `procurement:read`   | `200 GoodsReceipt` with lines; `400`, `403`, `404` |
| `POST /goods-receipts`                                               | `procurement:manage` | `201` draft; `400`, `403`                          |
| `PATCH /goods-receipts/:id`                                          | `procurement:manage` | `200`; `400`, `403`, `404`, `409` not a draft      |
| `POST /goods-receipts/:id/post`                                      | `procurement:manage` | `200` posted; `400`, `403`, `404`, `409` cancelled |
| `POST /goods-receipts/:id/cancel`                                    | `procurement:manage` | `200` cancelled; `400`, `403`, `404`, `409` posted |

All routes also answer `401` without a session. Owner and admin hold both permissions ([roles](../identity/roles.md#permission-matrix)); florists and couriers get `403`.

- **List:** cursor pagination, newest first ([API contract](../platform/api-contract.md#pagination)). Items carry no lines, only `itemCount` and `totalCost`. A user who does not work at every location sees only the receipts of their own locations; asking for another location is `403`.
- **Create:** `supplierId`, `locationId`, `items` are required; `supplierDocument`, `receivedAt`, `note` are optional.
- **Change:** any field may be sent; `null` clears an optional field; `items` replaces the whole list; an empty body is `400`.
- **Response:** `id`, `number` (`GR-<n>`), `status`, `locationId`, `supplier { id, name }`, `supplierDocument`, `receivedAt`, `note`, `totalCost`, `createdBy`, `postedBy`, `postedAt`, `cancelledAt`, timestamps, and `items`: `id`, `variantId`, `sku`, `productName`, `qty`, `unitCost`, `lineTotal`, `movementId`. Money is a string of minor units.

```json
{
  "supplierId": "<supplier id>",
  "locationId": "<location id>",
  "supplierDocument": "INV-2026-001",
  "items": [{ "variantId": "<variant id>", "qty": 50, "unitCost": "3500" }]
}
```

## Decisions

- **Draft, then post.** Staff check a delivery before stock changes, and the draft id gives idempotency.
- **Posted is final.** Mistakes are fixed by [write-offs](../inventory/write-offs.md) or counts (INV-05).
- **Florists have no access.** Receipts carry purchase prices, which florists must not see (`inventory:costs`). Revisit with POS if shops receive deliveries themselves.
- **Costs are visible to `procurement:read`.** A role with this permission sees purchase prices.
- **Logs carry ids and numbers only** (`GR-<n>`), never notes or supplier documents.
- **No outbox event and no metrics yet:** there is no consumer, as with the ledger.

## Not done yet

- Reversing a posted receipt, partial posting, receipts from a purchase order.
- A receiving flow for florists (quantities only).
- Outbox event `procurement.receipt_posted`.

Screens: [Receive goods](guides/goods-receipts.md).
