---
title: Admin UI
module: admin-ui
kind: overview
audience: [developer]
---

# Admin UI

The staff-facing screens of the network, served by the separate app `apps/admin` ([ADR-14](../../../init.md)): sign-in, the layout with navigation that shows each role only what it may use, staff management, and the catalog (products, variants, options, category trees) locations, stock and procurement (suppliers, goods receipts) screens, and the stock transfers and counts screens. Later features (documentation, POS) add screens inside the same frame.

Roadmap: ADM-01 ([#48](https://github.com/DevAgassi/flower-network/issues/48)), ADM-02 ([#49](https://github.com/DevAgassi/flower-network/issues/49)), ADM-03 ([#50](https://github.com/DevAgassi/flower-network/issues/50)), ADM-06 ([#140](https://github.com/DevAgassi/flower-network/issues/140)) in [ROADMAP.md](../../../ROADMAP.md) · Spec: [init.md](../../../init.md) ADR-14

## Pieces

| Piece                            | Code                                                          | Reference                                                    |
| -------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| App, session, routes, navigation | [`apps/admin/src/`](../../../apps/admin/src/)                 | [Admin](../../apps/admin.md)                                 |
| Server functions                 | [`server/`](../../../apps/admin/src/server/)                  | [Admin](../../apps/admin.md#session)                         |
| Client IP for login limits       | [`trust-proxy.ts`](../../../apps/api/src/http/trust-proxy.ts) | [Sign-in and sessions](../identity/sessions.md#login-limits) |
| UI catalogs                      | [`messages/`](../../../apps/admin/messages/)                  | [Localization](../platform/localization.md)                  |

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

## Guides

- [Sign in and out](guides/sign-in.md): all staff roles.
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

## Journal

Problems and their solutions: [journal.md](journal.md).
