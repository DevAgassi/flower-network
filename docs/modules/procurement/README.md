---
title: Procurement
module: procurement
kind: overview
audience: [developer]
---

# Procurement

Buying goods from suppliers. Today the module holds the **supplier directory**. Next, goods receipts with a unit cost (PRC-02, [#43](https://github.com/DevAgassi/flower-network/issues/43)) will create `receipt` stock movements and stock batches in [inventory](../inventory/README.md), so every batch carries what it cost.

Roadmap: PRC-01 ([#40](https://github.com/DevAgassi/flower-network/issues/40)) in [ROADMAP.md](../../../ROADMAP.md) · Spec: [init.md](../../../init.md)

## Pieces

| Piece               | Code                                                                                                                                                                           | Reference                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `suppliers`         | [`procurement.schema.ts`](../../../apps/api/src/procurement/procurement.schema.ts)                                                                                             | [Suppliers](suppliers.md#data)  |
| `/suppliers` routes | [`suppliers.controller.ts`](../../../apps/api/src/procurement/suppliers.controller.ts), [`procurement.contract.ts`](../../../apps/api/src/procurement/procurement.contract.ts) | [Suppliers](suppliers.md#api)   |
| `SuppliersService`  | [`suppliers.service.ts`](../../../apps/api/src/procurement/suppliers.service.ts)                                                                                               | [Suppliers](suppliers.md#rules) |

## How it fits together

```mermaid
flowchart LR
  staff[Owner / admin] -->|/suppliers| ctl[SuppliersController]
  ctl --> svc[SuppliersService] --> pg[(suppliers)]
  rcp[PRC-02 goods receipts] -. FK .-> pg
```

- Data: `suppliers`. Only this module reads or writes it.
- Events: none yet.
- No staff guide yet: there is no admin screen until ADM-03 ([#50](https://github.com/DevAgassi/flower-network/issues/50)).

## Journal

Problems and their solutions: [journal.md](journal.md).
