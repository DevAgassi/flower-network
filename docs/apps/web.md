---
title: Web
module: apps
kind: reference
audience: [developer]
---

# Web (`apps/web`)

TanStack Start 1 on Vite with Nitro 3 as the server: the storefront. The admin panel and the florist POS (`/pos`) are a separate app, [`apps/admin`](admin.md), from ADM-01 ([ADR-14](../decisions/ADR-014-admin-app.md)), so the storefront and the admin deploy and fail independently. Tailwind CSS 4, shadcn/ui components, TanStack Query, Router and Table.

## Source layout

```
src/
  routes/                 file-based routes; routeTree.gen.ts is generated — do not edit
                          $locale/ (home, products, $ (categories), $page (content pages), blog/ (articles), news/, holidays, p/$slug, stores, cart, checkout, orders/$token), sitemap[.]xml.ts, robots[.]txt.ts
  integrations/           TanStack Query provider and devtools
  lib/                    helpers (cn() for class names); api.server.ts: the API client of the web server; visitor-api.server.ts: `visitorApi()`; forwarded-for.ts
  components/             site-header, site-menu, site-tab-bar, site-footer, product-card, product-listing, store-hours, icons, button-class (the three buttons)
  fonts/                  Golos Text and Literata, served from our own origin, with their licences
  catalog/                server functions over the API (catalog.functions.ts), path and search helpers (catalog-paths.ts), locale-data.ts, navigation.ts (menu and tabs), store-hours.ts
  cart/                   cart cookie, which cart a visitor has (guest or account), cart server functions, pure cart logic, header badge hook
  checkout/               checkout server functions, pure form and slot logic, Leaflet delivery map
  content/                pages, articles, news and holidays staff write: server functions, Markdown and blocks turned into sections
  seo/                    seoHead and buildSitemap
  i18n/                   server functions getI18n/getPreferredLocale/setLocale, catalog loading, key types, catalog tests; money.server.ts (money formatter for server functions)
  env.server.ts           server-only environment schema
  server-plugins/         Nitro plugins (validate-env.ts runs at server start)
  router.tsx              router setup
  start.ts                CSRF check of server functions; global server-function middleware (503 when the API is unavailable, 429 when it rate-limited the visitor)
  styles.css              Tailwind entry with the design tokens (docs/modules/storefront/design.md)
```

## Talking to the API

Server functions (`createServerFn`) call the API through `apiClient()` from [`lib/api.server.ts`](../../apps/web/src/lib/api.server.ts) (never `createApiClient` directly): the typed client from `@flower/api-client` with `getServerEnv().API_URL`, so the API address never reaches the browser bundle. Paths, bodies and responses are typed from the API's OpenAPI document; when the API changes a shape, the web stops type-checking until it is updated ([API contract](../modules/platform/api-contract.md)). The catalog pages call the public `/storefront` endpoints this way ([`catalog.functions.ts`](../../apps/web/src/catalog/catalog.functions.ts)); `/` only redirects to the preferred locale, and the old API-health page is gone. `apiClient()` throws `ApiUnavailableError` on a network failure, or on a GET/HEAD that answers `502`/`503`/`504` or takes longer than 10 s, and the middleware in `start.ts` answers `503` + `Retry-After`; details in [Errors and API outages](../modules/storefront/README.md#errors-and-api-outages). Calls made while serving a visitor use `visitorApi()` ([`lib/visitor-api.server.ts`](../../apps/web/src/lib/visitor-api.server.ts)) instead: the same client plus `X-Forwarded-For` (via `forwardedFor` in `src/lib/`), so the API's [rate limits](../modules/platform/rate-limits.md) count the visitor, not the storefront server; in production the API's `TRUST_PROXY` must list this server. Pages and URLs: [Storefront](../modules/storefront/README.md).

## Rules

- URL search params are the single source of truth for catalog filters, pagination and the selected shop ([CLAUDE.md](../../CLAUDE.md)).
- `env.server.ts` is never imported from client code. Shared server-only helpers live in `*.server.ts` files, never as extra exports of a `*.functions.ts` file ([journal](../modules/storefront/journal.md)).
- `start.ts` registers the CSRF middleware itself. TanStack Start adds one by default only to an app without a `start.ts`; with the file, a removed line means no check ([journal](../modules/storefront/journal.md)). `SITE_URL` must be the address visitors use, or a browser that sends only `Origin` is refused.
- Leaflet touches `window`: the delivery map imports it dynamically inside `useEffect`, so it only loads on the client.
- Imports inside the app use the `#/` alias for `src/`.

## Scripts

| Script (`pnpm --filter @flower/web …`) | What it does                                  |
| -------------------------------------- | --------------------------------------------- |
| `dev`                                  | Vite dev server on port 3000                  |
| `build`                                | Builds to `.output/`                          |
| `start`                                | Runs `.output/server/index.mjs` in production |
| `lint` / `typecheck`                   | oxlint / tsc                                  |
| `test`                                 | Vitest (catalog tests)                        |

`vitest.config.ts` is separate from `vite.config.ts`: it loads no Start or Nitro plugins.

## Localization

UI texts live in `messages/<locale>.json` (repository root of the app, next to `src/`); the locale, catalogs, money and dates are described in [Localization](../modules/platform/localization.md).

Environment variables: [Configuration](../modules/platform/configuration.md#variables).
