---
title: Inventory
module: inventory
kind: overview
audience: [developer]
---

# Inventory

How many pieces of each variant every location holds, and why that number changed. The **ledger** (`stock_movements`) is the source of truth; `location_stocks.physical_qty` is a cache updated in the same transaction as the movement.

Roadmap: INV-01 ([#41](https://github.com/DevAgassi/flower-network/issues/41)), INV-02 ([#42](https://github.com/DevAgassi/flower-network/issues/42)), INV-03 ([#44](https://github.com/DevAgassi/flower-network/issues/44)), INV-04 ([#45](https://github.com/DevAgassi/flower-network/issues/45)), INV-05 ([#46](https://github.com/DevAgassi/flower-network/issues/46)), INV-06 ([#47](https://github.com/DevAgassi/flower-network/issues/47)), INV-07 ([#51](https://github.com/DevAgassi/flower-network/issues/51)), INV-08 ([#79](https://github.com/DevAgassi/flower-network/issues/79)) in [ROADMAP.md](../../../ROADMAP.md) · Design: [stock ledger as the source of truth](../../architecture.md#stock-ledger-as-the-source-of-truth)

## Pieces

| Piece                                                                 | Code                                                                                                                                                                                                                                                                                                                                                                 | Reference                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `location_stocks`, `stock_movements`                                  | [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts)                                                                                                                                                                                                                                                                                         | [Stock ledger](ledger.md#data)             |
| `StockLedger` for other modules                                       | [`stock-ledger.service.ts`](../../../apps/api/src/inventory/stock-ledger.service.ts), [`stock-plan.ts`](../../../apps/api/src/inventory/stock-plan.ts)                                                                                                                                                                                                               | [Stock ledger](ledger.md#applymovements)   |
| `stock_batches`, `stock_batch_consumptions`, FIFO                     | [`inventory.schema.ts`](../../../apps/api/src/inventory/inventory.schema.ts), [`batch-plan.ts`](../../../apps/api/src/inventory/batch-plan.ts)                                                                                                                                                                                                                       | [Stock batches](batches.md#data)           |
| `write_offs`, `write_off_items`, `/write-offs`                        | [`write-offs.service.ts`](../../../apps/api/src/inventory/write-offs.service.ts), [`write-offs.controller.ts`](../../../apps/api/src/inventory/write-offs.controller.ts), [`write-offs.contract.ts`](../../../apps/api/src/inventory/write-offs.contract.ts)                                                                                                         | [Write-offs](write-offs.md#data)           |
| `stock_transfers`, `stock_transfer_items`, `/stock-transfers`         | [`stock-transfers.service.ts`](../../../apps/api/src/inventory/stock-transfers.service.ts), [`stock-transfers.controller.ts`](../../../apps/api/src/inventory/stock-transfers.controller.ts), [`stock-transfers.contract.ts`](../../../apps/api/src/inventory/stock-transfers.contract.ts), [`transfer-lines.ts`](../../../apps/api/src/inventory/transfer-lines.ts) | [Transfers](transfers.md#data)             |
| `assemblies`, `assembly_items`, `assembly_components`, `/assemblies`  | [`assemblies.service.ts`](../../../apps/api/src/inventory/assemblies.service.ts), [`assemblies.controller.ts`](../../../apps/api/src/inventory/assemblies.controller.ts), [`assemblies.contract.ts`](../../../apps/api/src/inventory/assemblies.contract.ts), [`assembly-lines.ts`](../../../apps/api/src/inventory/assembly-lines.ts)                               | [Assemblies](assemblies.md#data)           |
| `stock_counts`, `stock_count_items`, `/stock-counts`                  | [`stock-counts.service.ts`](../../../apps/api/src/inventory/stock-counts.service.ts), [`stock-counts.controller.ts`](../../../apps/api/src/inventory/stock-counts.controller.ts), [`stock-counts.contract.ts`](../../../apps/api/src/inventory/stock-counts.contract.ts), [`count-lines.ts`](../../../apps/api/src/inventory/count-lines.ts)                         | [Stock counts](counts.md#data)             |
| `GET /locations/:locationId/stock` etc.                               | [`inventory.controller.ts`](../../../apps/api/src/inventory/inventory.controller.ts), [`inventory.contract.ts`](../../../apps/api/src/inventory/inventory.contract.ts)                                                                                                                                                                                               | [Stock ledger](ledger.md#read-api)         |
| `stock_reservations`, `StockReservations` (reserve, release, consume) | [`stock-reservations.service.ts`](../../../apps/api/src/inventory/stock-reservations.service.ts), [`reservation-plan.ts`](../../../apps/api/src/inventory/reservation-plan.ts)                                                                                                                                                                                       | [Reservations](reservations.md)            |
| `stock_reconciliations`, nightly `LedgerReconciliation`               | [`ledger-reconciliation.service.ts`](../../../apps/api/src/inventory/ledger-reconciliation.service.ts), [`ledger-checks.ts`](../../../apps/api/src/inventory/ledger-checks.ts)                                                                                                                                                                                       | [Reconciliation](ledger.md#reconciliation) |
| `GET /availability` (public), `AvailabilityService`                   | [`availability.ts`](../../../apps/api/src/inventory/availability.ts), [`availability.service.ts`](../../../apps/api/src/inventory/availability.service.ts), [`availability.controller.ts`](../../../apps/api/src/inventory/availability.controller.ts), [`availability.contract.ts`](../../../apps/api/src/inventory/availability.contract.ts)                       | [Availability](availability.md)            |

## How it fits together

```mermaid
flowchart LR
  doc[Document service: receipt, transfer, count, sale] -->|applyMovements in its transaction| led[StockLedger]
  led --> pg[(location_stocks, stock_movements, stock_batches)]
  staff[Owner, admin, florist] -->|GET stock, movements| ctl[InventoryController] --> svc[InventoryService] --> pg
  svc -->|variantSummaries| cat[catalog: CatalogService]
```

- Data: `location_stocks`, `stock_movements` and `stock_reservations`. Only this module reads or writes them. Other modules never update stock directly; they call `StockLedger.applyMovements` inside their own transaction.
- Every adding movement creates a batch (age, unit cost); every removing one consumes batches FIFO: [Stock batches](batches.md).
- There is no free-form write endpoint: every movement comes from a document. The first is the [goods receipt](../procurement/goods-receipts.md) (adds stock); the first inventory document is the [write-off](write-offs.md) (removes it). A [transfer](transfers.md) does both: it ships stock out of one location, keeps it in transit, and receives it into another with the original batch dates and costs. A [stock count](counts.md) adds or removes the difference between the shelf and the system, and is the only document that may add pieces nobody received. An [assembly](assemblies.md) consumes components and produces bouquets of a stocked kit in one call; the bouquet batch costs what its flowers cost.
- Availability: what a store can sell now, computed from `location_stocks` on request, including `made_to_order` kits: [Availability](availability.md).
- Events: none yet. Availability is a pull API with no cache, so nothing consumes a change. The storefront store filter (STF-02) is a pull too (`availableVariantIds`, no projection). The first consumer (storefront cache invalidation, or a projection once one store holds tens of thousands of in-stock variants) adds `inventory.stock_changed`.

## Data model

| Table                                                 | Holds                                                               | Details                            |
| ----------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------- |
| `location_stocks`                                     | physical and reserved pieces per location and variant               | [Ledger](ledger.md#data)           |
| `stock_movements`                                     | immutable ledger of every physical change, with its source document | [Ledger](ledger.md#data)           |
| `stock_reservations`                                  | pieces held for orders, with their own states                       | [Reservations](reservations.md)    |
| `stock_reconciliations`                               | one row per nightly ledger check                                    | [Ledger](ledger.md#reconciliation) |
| `stock_batches`, `stock_batch_consumptions`           | FIFO batches (age, unit cost) and what each movement took           | [Batches](batches.md#data)         |
| `write_offs`, `write_off_items`                       | write-off documents                                                 | [Write-offs](write-offs.md#data)   |
| `stock_transfers`, `stock_transfer_items`             | transfers between locations                                         | [Transfers](transfers.md#data)     |
| `stock_counts`, `stock_count_items`                   | stock counts                                                        | [Counts](counts.md#data)           |
| `assemblies`, `assembly_items`, `assembly_components` | bouquet assemblies and the recipe snapshot                          | [Assemblies](assemblies.md#data)   |

## Reconciliation

A nightly job (04:00, in the relay process) checks `location_stocks`, the batches and the reservations against the ledger, stores the result in `stock_reconciliations`, exports metrics and alerts. It reports only and never repairs: [Reconciliation](ledger.md#reconciliation).

Each document feature calls `applyMovements`.

## Guides

- [See the stock](guides/stock.md): owner, admin and florist.
- [Move goods between locations](guides/transfers.md): florist, admin and owner.
- [Count the stock](guides/counts.md): florist, admin and owner.
- [Write off goods](guides/write-offs.md): florist, admin and owner.
- [Assemble bouquets](guides/assemblies.md): florist, admin and owner.

## Journal

Problems and their solutions: [journal.md](journal.md).
