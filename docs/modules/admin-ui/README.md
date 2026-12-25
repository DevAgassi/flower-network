---
title: Admin UI
module: admin-ui
kind: overview
audience: [developer]
---

# Admin UI

The staff-facing screens of the network, served by the separate app `apps/admin` ([ADR-14](../../decisions/ADR-014-admin-app.md)): sign-in, the layout with navigation that shows each role only what it may use, staff management, and the catalog (products, variants, options, category trees) locations, stock and procurement (suppliers, goods receipts) screens, the stock transfers, counts, write-offs and bouquet assembly, and promotions with coupon codes screens, and the documentation section (`docs/` filtered by role, with a Help button on every screen and an editor that opens pull requests). Later features (POS) add screens inside the same frame.

Roadmap: ADM-01 ([#48](https://github.com/DevAgassi/flower-network/issues/48)), ADM-02 ([#49](https://github.com/DevAgassi/flower-network/issues/49)), ADM-03 ([#50](https://github.com/DevAgassi/flower-network/issues/50)), ADM-06 ([#140](https://github.com/DevAgassi/flower-network/issues/140)), ADM-07 ([#141](https://github.com/DevAgassi/flower-network/issues/141)), ADM-04 ([#95](https://github.com/DevAgassi/flower-network/issues/95)), ADM-05 ([#114](https://github.com/DevAgassi/flower-network/issues/114)) in [ROADMAP.md](../../../ROADMAP.md) · Decisions: [ADR-14](../../decisions/ADR-014-admin-app.md), [ADR-18](../../decisions/ADR-018-docs-editing.md)

## Pieces

| Piece                            | Code                                                                                                                                          | Reference                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| App, session, routes, navigation | [`apps/admin/src/`](../../../apps/admin/src/)                                                                                                 | [Admin](../../apps/admin.md)                                 |
| Server functions                 | [`server/`](../../../apps/admin/src/server/)                                                                                                  | [Admin](../../apps/admin.md#session)                         |
| Client IP for login limits       | [`trust-proxy.ts`](../../../apps/api/src/http/trust-proxy.ts)                                                                                 | [Sign-in and sessions](../identity/sessions.md#login-limits) |
| UI catalogs                      | [`messages/`](../../../apps/admin/messages/)                                                                                                  | [Localization](../platform/localization.md)                  |
| Documentation section            | [`docs/`](../../../apps/admin/src/docs/), [`server/docs.functions.ts`](../../../apps/admin/src/server/docs.functions.ts)                      | [Admin](../../apps/admin.md#documentation-section)           |
| Editing documents                | [`server/docs-editing/`](../../../apps/admin/src/server/docs-editing/), [`doc-editor.tsx`](../../../apps/admin/src/components/doc-editor.tsx) | [Admin](../../apps/admin.md#editing-documents)               |

## How it fits together

```mermaid
sequenceDiagram
  participant B as Browser (SPA)
  participant A as apps/admin server
  participant API as apps/api
  B->>A: server function (cookie sent automatically)
  A->>API: request with Bearer token and X-Forwarded-For
  API-->>A: data, or 401
  A-->>B: data, or clears the cookie and redirects to /login
```

- Data: none of its own; everything comes from the API. The session token lives only in an `httpOnly` cookie.
- Events: none.
- Stock documents: goods receipts, transfers, counts, write-offs (`/write-offs`) and bouquet assembly (`/assemblies`) share the status badge, variant picker and `DocumentError` from [`components/documents/`](../../../apps/admin/src/components/documents/). The detail pages of counts, transfers, write-offs and assemblies use one hook, [`useDocumentActions`](../../../apps/admin/src/documents/use-document-actions.ts), for save, post and cancel: pending state, error, shortages, confirm dialog, and reload after success or a status `409`. Goods receipts do not use it yet.
- A write-off line has a reason and an optional pinned batch (loaded from the location's open batches). The assembly kit picker asks `GET /products` for `kitType=stocked`, and the draft shows the API's "Components needed" preview.
- `stockFailure` keeps `insufficient_batch_stock` shortages next to `insufficient_stock`. A batch shortage is named by the line with the same `batchId`, with the batch date taken from the loaded batches when known. For an assembly, short variants are components and are named from the components preview.

- Orders (ADM-08): `/orders` lists and searches, `/orders/$number` shows one order with its payments, refunds, returns and history. [`orders/actions.ts`](../../../apps/admin/src/orders/actions.ts) suggests the next step from the state, the shipment method and the payment; the API decides, and a `409` reloads the page with the reason. The counter queue sends its steps through the same server function (`transitionOrder`). Every order number in the admin is an [`OrderLink`](../../../apps/admin/src/components/order-link.tsx).

## Guides

- [Set up the shop for the first time](../platform/guides/owner-first-setup.md): owner.
- [Sign in and out](guides/sign-in.md): all staff roles.
- [Read the documentation](guides/docs.md): all staff roles.
- [Correct a document](guides/edit-docs.md): owner and admin.
- [Manage staff](guides/staff.md): owner and admin.
- [Manage products](../catalog/guides/products.md): owner and admin.
- [Manage categories](../catalog/guides/categories.md): owner and admin.
- [Manage options](../catalog/guides/options.md): owner and admin.
- [Set up bouquets](../catalog/guides/bouquets.md): owner and admin.
- [Manage locations](../locations/guides/locations.md): owner and admin.
- [See the stock](../inventory/guides/stock.md): owner, admin and florist.
- [Manage suppliers](../procurement/guides/suppliers.md): owner and admin.
- [Receive goods](../procurement/guides/goods-receipts.md): owner and admin.
- [Move goods between locations](../inventory/guides/transfers.md): florist, admin and owner.
- [Count the stock](../inventory/guides/counts.md): florist, admin and owner.
- [Write off goods](../inventory/guides/write-offs.md): florist, admin and owner.
- [Assemble bouquets](../inventory/guides/assemblies.md): florist, admin and owner.
- [Manage promotions and coupon codes](../pricing/guides/promotions.md): owner and admin.
- [Write and publish pages of the site](../content/guides/pages.md): owner and admin.
- [Find and follow an order](../orders/guides/orders-screen.md): owner, admin and florist.
- [Find a customer](../customers/guides/customers-screen.md): owner and admin.

## Journal

Problems and their solutions: [journal.md](journal.md).
