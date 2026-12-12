---
title: Procurement
module: procurement
kind: overview
audience: [developer]
---

# Procurement

Buying goods from suppliers. The module holds the **supplier directory** and **goods receipts**. Posting a receipt creates `receipt` stock movements and stock batches in [inventory](../inventory/README.md), so every batch carries what it cost.

Roadmap: PRC-01 ([#40](https://github.com/DevAgassi/flower-network/issues/40)), PRC-02 ([#43](https://github.com/DevAgassi/flower-network/issues/43)) in [ROADMAP.md](../../../ROADMAP.md)

## Pieces

| Piece                                   | Code                                                                                                                                                                                           | Reference                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `suppliers`                             | [`procurement.schema.ts`](../../../apps/api/src/procurement/procurement.schema.ts)                                                                                                             | [Suppliers](suppliers.md#data)              |
| `/suppliers` routes                     | [`suppliers.controller.ts`](../../../apps/api/src/procurement/suppliers.controller.ts), [`procurement.contract.ts`](../../../apps/api/src/procurement/procurement.contract.ts)                 | [Suppliers](suppliers.md#api)               |
| `SuppliersService`                      | [`suppliers.service.ts`](../../../apps/api/src/procurement/suppliers.service.ts)                                                                                                               | [Suppliers](suppliers.md#rules)             |
| `goods_receipts`, `goods_receipt_items` | [`procurement.schema.ts`](../../../apps/api/src/procurement/procurement.schema.ts)                                                                                                             | [Goods receipts](goods-receipts.md#data)    |
| `/goods-receipts` routes                | [`goods-receipts.controller.ts`](../../../apps/api/src/procurement/goods-receipts.controller.ts), [`goods-receipts.contract.ts`](../../../apps/api/src/procurement/goods-receipts.contract.ts) | [Goods receipts](goods-receipts.md#api)     |
| `GoodsReceiptsService`                  | [`goods-receipts.service.ts`](../../../apps/api/src/procurement/goods-receipts.service.ts)                                                                                                     | [Goods receipts](goods-receipts.md#posting) |

## How it fits together

```mermaid
flowchart LR
  staff[Owner / admin] -->|/suppliers| ctl[SuppliersController]
  ctl --> svc[SuppliersService] --> pg[(suppliers)]
  staff -->|/goods-receipts| rctl[GoodsReceiptsController]
  rctl --> rsvc[GoodsReceiptsService] --> rpg[(goods_receipts, items)]
  rsvc -. FK .-> pg
  rsvc -->|applyMovements| led[inventory: StockLedger]
  rsvc -->|assertStockable| cat[catalog: CatalogService]
```

- Data: `suppliers`, `goods_receipts`, `goods_receipt_items`. Only this module reads or writes them.
- Events: none yet.

## Data model

| Table                                   | Holds                                                           | Details                                  |
| --------------------------------------- | --------------------------------------------------------------- | ---------------------------------------- |
| `suppliers`                             | supplier directory                                              | [Suppliers](suppliers.md#data)           |
| `goods_receipts`, `goods_receipt_items` | receipt documents: supplier, location, variants, purchase price | [Goods receipts](goods-receipts.md#data) |

## Guides

- [Manage suppliers](guides/suppliers.md): owner and admin.
- [Receive goods](guides/goods-receipts.md): owner and admin.

## Journal

Problems and their solutions: [journal.md](journal.md).
