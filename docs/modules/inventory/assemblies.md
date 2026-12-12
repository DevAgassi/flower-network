---
title: Bouquet assembly
module: inventory
kind: reference
audience: [developer]
---

# Bouquet assembly

Issue: [#47](https://github.com/DevAgassi/flower-network/issues/47). An assembly is the document that turns components into ready bouquets of `stocked` kits ([composition](../catalog/composition.md)). Staff enter it as a **draft**, then **post** it. Posting consumes the components and produces the bouquets through the [stock ledger](ledger.md) and records what they cost.

## Data

**`assemblies`** — `id` (UUIDv7), `number`, `status`, `location_id`, `note`, `total_cost`, `created_by`, `posted_by`, `posted_at`, `cancelled_at`, `created_at`, `updated_at`.

- `number` is an identity column (`generated always`, unique). The API shows it as `AS-<n>`. Numbers may have gaps.
- `status`: `draft`, `posted`, `cancelled`.
- `note` is optional, 1…2000 characters after trimming.
- `total_cost` (minor units, `bigint`) is null until posted, then the sum of the item costs.
- CHECKs: `total_cost >= 0`; `total_cost` and `posted_at` are set exactly when `status = posted`, `posted_by` exactly when `posted_at` is set; `cancelled_at` is set exactly when `status = cancelled`.
- Indexes `(location_id, id)`, `(status, id)` serve the list filters.

**`assembly_items`** — `id`, `assembly_id`, `position`, `variant_id` (the kit), `qty` (bouquets), `movement_id` (the `assembly_produce` movement; null until posted, unique), `unit_cost`, `cost` (minor units, null until posted).

- CHECKs: `qty > 0`, `unit_cost >= 0`, `cost >= 0`. Unique `(assembly_id, variant_id)`: each kit once.
- `assembly_id` cascades on delete; only draft lines are ever replaced.

**`assembly_components`** — the snapshot of what posting consumed: `id`, `assembly_item_id`, `position`, `variant_id`, `qty_per_kit`, `qty` (pieces consumed, `qty_per_kit × bouquets`), `movement_id` (the `assembly_consume` movement, unique), `cost` (minor units).

- Written **only at posting**, from the recipe read at that moment, so a later recipe change does not rewrite history. CHECKs: `qty_per_kit > 0`, `qty > 0`, `cost >= 0`. Cascades with its item.

Schema: [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts), migration `0016_inventory_assemblies.sql`.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: POST /assemblies
  draft --> draft: PATCH
  draft --> posted: post
  draft --> cancelled: cancel
```

- A **posted** assembly is final: it cannot be changed or cancelled (`409`). There is no disassembly.
- A **cancelled** assembly cannot be posted or changed (`409`).
- Creating a draft moves no stock.

## Validation

Checked at create, at every change and again at posting. A failure is `400`.

- The location is active (`LocationsService.assertActive`); the user has access to it (`assertLocationAccess`, `403`).
- Every line names a live, sellable variant that is a **stocked kit** (`CatalogService.assertAssemblable`). The error lists the unknown, deleted, not sellable or not stocked ids. A `made_to_order` kit holds no stock and is refused.
- The body: 1…50 lines, each kit once, `qty` 1…1000 bouquets.
- Component stock is **not** checked on a draft; posting answers `409 insufficient_stock` from the ledger.

Inside a transaction the checks run on the transaction's connection, so a locked assembly never waits for a second pool connection.

Error order: `404` → `403` → `409` (status) → `400` (validation) → `409` (stock).

## Posting

One transaction:

1. Lock the assembly row `FOR UPDATE`; `404` when missing.
2. Check access and status.
3. Run the validation again.
4. Read the recipes of all kits (`CatalogService.kitRecipes`, one statement, in the same transaction).
5. Call `StockLedger.applyMovements` once with `source = assembly/<id>` ([`assembly-lines.ts`](../../../apps/api/src/inventory/assembly-lines.ts)): per item, one `assembly_consume` line per recipe component (`qty = -(qty per kit × bouquets)`, FIFO) and then one `assembly_produce` line of the kit with `batch: { costOfLines: <the item's consume lines> }`.
6. Per item save the components (`movement_id`, `cost` = sum of the consumed shares), then the item's `movement_id`, `unit_cost` and `cost`; set `status = posted`, `posted_at`, `posted_by` and `total_cost`.

Changes and cancellation take the same row lock, so they never interleave with a posting. The catalog is **not locked** while posting: the recipes are read in one statement, so they are consistent, but a recipe edited a moment later applies to the next assembly only.

The produced batch gets `received_at` = posting time: assembled bouquets are as old as the assembly, not as the flowers.

### Idempotency

Posting a posted assembly answers `200` with the same document and writes nothing. The draft id is the idempotency key ([CLAUDE.md](../../../CLAUDE.md)), so no `Idempotency-Key` header is needed, and two parallel posts write the movements once. **Cancelling a cancelled assembly is also a `200` no-op.** A duplicate draft is harmless: it moves no stock.

## Cost of a bouquet

A bouquet costs what its flowers cost. Which batches FIFO consumes is decided inside the ledger call, so the produce line cannot name a unit cost in advance: it carries `costOfLines` and the planner derives the cost ([Stock batches](batches.md#fifo-rules), [journal](journal.md)).

- Component cost = sum of `qty × unit_cost` of the consumed batch shares. Item `cost` = sum of its component costs. `total_cost` = sum of the item costs. These totals are **exact**.
- The produced batch `unit_cost` = item cost ÷ bouquets, **rounded half up** to a minor unit, so `unit_cost × qty` may differ from `cost` by up to half a minor unit per bouquet. The document keeps the exact numbers.
- Components are consumed FIFO only: a line cannot name a batch. The recipe cannot be changed for one assembly (deviations belong to the POS, POS-04).

## API

| Endpoint                                             | Permission           | Response                                                                   |
| ---------------------------------------------------- | -------------------- | -------------------------------------------------------------------------- |
| `GET /assemblies?status=&locationId=&limit=&cursor=` | `inventory:read`     | `200 AssemblyPage`; `400`, `403`                                           |
| `GET /assemblies/:id`                                | `inventory:read`     | `200 Assembly` with lines; `400`, `403`, `404`                             |
| `POST /assemblies`                                   | `inventory:assemble` | `201` draft; `400`, `403`                                                  |
| `PATCH /assemblies/:id`                              | `inventory:assemble` | `200`; `400`, `403`, `404`, `409` not a draft                              |
| `POST /assemblies/:id/post`                          | `inventory:assemble` | `200` posted; `400`, `403`, `404`, `409` cancelled or `insufficient_stock` |
| `POST /assemblies/:id/cancel`                        | `inventory:assemble` | `200` cancelled (also when already cancelled); `403`, `404`, `409` posted  |

All routes also answer `401` without a session. Owner, admin and florist hold `inventory:assemble` ([roles](../identity/roles.md#permission-matrix)); couriers get `403`.

- **List:** cursor pagination, newest first ([API contract](../platform/api-contract.md#pagination)). Items carry no lines, only `itemCount` and `totalCost`. A user who does not work at every location sees only their own locations; asking for another one is `403`.
- **Create:** `locationId` and `items` are required, `note` is optional. A line is `{ variantId, qty }`.
- **Change:** any field may be sent; `null` clears `note`; `items` replaces the whole list; an empty body is `400`.
- **Response:** `id`, `number` (`AS-<n>`), `status`, `locationId`, `note`, `totalCost`, `createdBy`, `postedBy`, `postedAt`, `cancelledAt`, timestamps, and `items`: `id`, `variantId`, `sku`, `productName`, `qty`, `movementId`, `batchId` (the produced batch), `unitCost`, `cost`, `components`: `variantId`, `sku`, `productName`, `qtyPerKit`, `qty`, `movementId`, `cost`, `batches` (`{ batchId, qty, receivedAt, unitCost }` consumed shares). Money is a string of minor units.
- **Preview:** a draft or cancelled assembly shows `components` computed from the **current** recipe (`qtyPerKit`, `qty`; `movementId` and `cost` null, `batches` empty). A posted one shows the stored snapshot.

```json
{
  "locationId": "<location id>",
  "note": "Morning bouquets",
  "items": [
    { "variantId": "<kit variant id>", "qty": 4 },
    { "variantId": "<kit variant id>", "qty": 2 }
  ]
}
```

### Costs visibility

`totalCost`, `unitCost`, item and component `cost` and share `unitCost` are `null` unless the caller has `inventory:costs` (owner, admin). A florist assembles without seeing purchase prices.

## Decisions

- **Draft, then post**, as for write-offs: the draft id gives idempotency.
- **Florists assemble and post themselves.** Assembly is daily shop work.
- **Stocked kits only.** A `made_to_order` kit is assembled per order and holds no stock.
- **Recipe snapshot at posting.** The draft keeps no components; the recipe may change until the moment of posting.
- **No recipe deviations.** A different mix of flowers is a custom bouquet at the POS (POS-04), not an assembly.
- **FIFO only for components.** Keeps the age and cost analytics honest and the document simple.
- **Cost derived in the planner** (`costOfLines`), not before or after the ledger call.
- **Archived locations are refused**, as for receipts.
- **Logs carry ids and numbers only** (`AS-<n>`), never notes.
- **No outbox event and no metrics yet:** there is no consumer (the first one, for example storefront cache invalidation, adds `inventory.stock_changed`).

## Not done yet

- POS screens. The admin screen is done (ADM-07, [guide](guides/assemblies.md)).
- Disassembly and reversal of a posted assembly.
- Recipe deviations (POS-04).
- Choosing the batch of a component.
- Stock of a kit that was switched away from `stocked`: it stays, assembling that kit is refused, and [availability](availability.md) ignores it.
