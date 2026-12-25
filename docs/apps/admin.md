---
title: Admin
module: apps
kind: reference
audience: [developer]
---

# Admin (`apps/admin`)

TanStack Start 1 on Vite with Nitro 3: the staff admin panel, and later the florist POS ([ADR-14](../decisions/ADR-014-admin-app.md)). It is a separate app from the storefront ([Web](web.md)), so a storefront overload or deploy never takes the admin and the till down, and the admin can be closed off on its own (subdomain, VPN). Tailwind CSS 4, shadcn/ui components, TanStack Query and Router. Module: [admin-ui](../modules/admin-ui/README.md).

## SPA mode with its own server

Start runs with `spa.enabled`: pages render in the browser and the HTML shell is prerendered at build. The app still has a server (Nitro) for **server functions**. They hold the session token, so the browser never sees it and never calls the API directly. Flow: browser → server function → API with `Authorization: Bearer` and `X-Forwarded-For`.

The built server needs `TSS_SHELL=true` (set in `start` and in the image). Without it the server renders every page itself and answers `500` when the API is down ([journal](../modules/admin-ui/journal.md)).

## Source layout

```
src/
  routes/
    __root.tsx              document shell only: no loader (see the journal)
    _app.tsx                pathless layout: loads the session and i18n, wraps the i18n provider
    _app/login.tsx          sign-in page
    _app/setup.tsx          first-run setup: first owner, then network settings
    _app/_authed.tsx        pathless layout: needs a session; sidebar, account menu, sign-out
    _app/_authed/index.tsx  home: sections the user may open
    _app/_authed/staff.tsx, staff/index.tsx, staff/new.tsx, staff/$id.tsx   staff screens
    _app/_authed/products.tsx, products/index.tsx, new.tsx, $id.tsx         products and variants (layout: catalog:manage)
    _app/_authed/option-types.tsx                                           option types and values (layout: catalog:manage)
    _app/_authed/taxonomies.tsx, taxonomies/index.tsx, $id.tsx              category trees and categories (layout: catalog:manage)
    _app/_authed/locations.tsx, locations/index.tsx, new.tsx, $id.tsx       stores and warehouses (layout: locations:manage)
    _app/_authed/stock.tsx, stock/index.tsx                                 stock: balances, batches, movements (layout: inventory:read)
    _app/_authed/suppliers.tsx, suppliers/index.tsx, new.tsx, $id.tsx       suppliers (layout: procurement:read; new: procurement:manage)
    _app/_authed/goods-receipts.tsx, goods-receipts/index.tsx, new.tsx, $id.tsx   goods receipts (layout: procurement:read; new: procurement:manage)
    _app/_authed/docs.tsx, docs/index.tsx, docs/$.tsx                       documentation: list and search, one document (every signed-in user)
    _app/_authed/docs/edit.$.tsx                                            editor of a document (docs:edit)
    api.pos.feed.ts         server route GET /api/pos/feed?store=: pipes the API order feed (SSE) to the browser, see pos/order-feed.md
    _app/_authed/$.tsx      splat: unknown URL inside the layout -> "page not found"
    routeTree.gen.ts        generated; do not edit
  server/                   server only; imported from server functions, never from components
    session.ts              pure helpers: cookie name and options, X-Forwarded-For (unit-tested)
    api.ts                  requestApi, session cookie read/save/clear, onUnauthorized
    auth-middleware.ts      authMiddleware: no cookie -> redirect to /login; else context.api
    auth.functions.ts       getSession, login, logout, setLocale
    setup.functions.ts      createOwner (first-run setup)
    setup-state.ts          ownerExists: asks the API until the first "yes"
    staff.functions.ts      list, get, create, update, reset password, location options
    products.functions.ts   products, variants, product categories, product option types
    option-types.functions.ts option types and values
    taxonomies.functions.ts taxonomies and taxons
    locations.functions.ts  locations, archive and restore
    stock.functions.ts      balances, batches, movements, variant summary
    suppliers.functions.ts  suppliers, archive and restore
    goods-receipts.functions.ts goods receipts: list, get, create, update, post, cancel
    docs.ts                 bundles docs/**/*.md (import.meta.glob ?raw); getLibrary()
    docs.functions.ts       listDocs, getDoc, searchDocs: only what the user's role may read; getDocDraft, proposeDocEdit
    docs-editing/           editing.ts (rules), repository.ts (interface), github-repository.ts, fake-repository.ts, format.ts
    failure.ts              shared mapping of API 400/403/404/409 to a typed failure
  navigation.ts             navigation items, the permission each needs, the guide of each section; sectionOf(pathname)
  docs/                     library.ts (frontmatter parser, canRead, search, grouping; pure), links.ts (link in a document ->
                            admin page, GitHub or anchor), folder.ts (node: read docs/ for the build check and tests),
                            query.ts (docsIndexQuery), labels.ts (module and kind labels)
  setup/step.ts             setupStep: what the visitor still has to do in the first-run setup
  lib/require-permission.ts route guard
  staff/permissions.ts      client mirror of the staff rules (hides what the API would refuse)
  lib/slugify.ts            name to slug, Ukrainian transliteration (KMU 2010)
  catalog/tree.ts           nestTaxons (flat list to tree), subtreeIds
  catalog/option-labels.ts  option values of a variant as a label ("60 cm")
  locations/hours.ts        opening hours: form rows to and from the API (00:00 close = 24:00)
  locations/coordinates.ts  coordinate parsing and validation per location kind
  locations/accessible.ts   locations the user may open (florists: their own)
  stock/labels.ts           labels and links for movement types and sources
  suppliers/payload.ts      supplier form to API payload
  documents/                shared by document screens: money.ts (parseMoneyInput from @flower/i18n, minor units as bigint, parseCost(text, currency)),
                            datetime.ts (date-time input to ISO, "not in the future" check), totals.ts (bigint line and receipt totals)
  session.ts                sessionQuery (TanStack Query)
  components/               shared UI (ui/ = shadcn), markdown.tsx (document renderer), language switcher, dialogs, forms (staff, product,
                            variants, product categories, product option types, option type and value dialog, taxonomy, taxon, location,
                            supplier, goods receipt), hours editor, stock tabs, supplier picker
  components/documents/     document-status-badge (draft, posted, cancelled), variant-picker (product search, pick a variant)
  i18n/                     catalog loading, key types, catalog tests
  env.server.ts             server-only environment schema
  server-plugins/           validate-env.ts runs at server start
messages/<locale>.json      UI catalogs
```

## Session

- **Cookie.** `login` stores the API token in an `httpOnly`, `SameSite=Strict` cookie, 7 days at most (the API's absolute lifetime; the API still decides validity, 12 h idle). Its name is `__Host-session` in production (`Secure`, `Path=/`, no `Domain`) and `session` in development, which has no HTTPS. See [Sign-in and sessions](../modules/identity/sessions.md#browser-and-cookie).
- **Every API call** goes through `requestApi(token?)` in [`server/api.ts`](../../apps/admin/src/server/api.ts). It adds `X-Forwarded-For` (the incoming chain plus the address the admin server saw) and the bearer token. `authMiddleware` puts the authenticated client into `context.api`.
- **401.** `onUnauthorized(response)` deletes the cookie and redirects to `/login`. Call it on every non-2xx answer of an authenticated call.
- **Cached session.** `_app` loads `GET /auth/me` plus the catalog through `sessionQuery` with `fetchQuery` and a 5-minute `staleTime`, so navigation costs no API round trip. After sign-in and after a language change the query is invalidated; sign-out removes it.
- **`/login` always re-checks**: it fetches the session with `staleTime: 0`, so a stale cache cannot bounce the user between `/` and `/login`.
- **API down.** `getSession` throws when the API is unreachable; the route shows a retry screen instead of treating it as signed out.

## First-run setup

`/setup` has two steps, and [`setupStep`](../../apps/admin/src/setup/step.ts) decides which one a visitor sees:

1. **Nobody is signed in and there is no owner:** create the owner with a [setup code](../modules/identity/sessions.md#the-first-owner).
2. **A user with `settings:manage` is signed in and `configuredAt` is empty:** confirm the [network settings](../modules/platform/settings.md#first-run-setup).

- `getSession` returns the step. `/login` and `_authed` redirect to `/setup` while there is one.
- The admin server asks `GET /setup` until the first "yes" and then remembers it. No answer from the API also counts as "yes": the sign-in page is the safe one to show in doubt.
- While `configuredAt` is empty, the admin server does not cache the settings, so the redirect ends with the save.
- The seed command on step 2 is not shown in production.

## Navigation and permissions

[`navigation.ts`](../../apps/admin/src/navigation.ts) lists the items; `GET /auth/me` returns `permissions`, and items whose permission the user lacks are not shown. To add a screen:

1. Create the route under `routes/_app/_authed/`.
2. Add an entry to `NAV_ITEMS` with `to`, `labelKey` (a key in the `nav` namespace), `icon` and `permission` (no permission = every signed-in user). Extend the `to` and `labelKey` unions. Add `descriptionKey` (`descriptions.<section>` in the `home` namespace) for the card text on the home page; Home itself has none. Set `guide` to the path of the section's guide (relative to `docs/`, no `.md`): the header shows **Help** on every page of the section when the user may read it. `navigation.spec.ts` fails when a section has no guide or the guide does not exist.
3. In the route add `beforeLoad: ({ context }) => requirePermission(context, '<area:action>')`. Without the permission the user sees a "no access" page at the **same URL** (a `notFound` with a reason, rendered by `RouteNotFound`).
4. Add the label to the catalogs.

This is convenience only: the API enforces every permission itself ([Roles](../modules/identity/roles.md)).

## Stock and procurement screens

| Route                    | Permission                                   | What                                                                                                                                                                                                                                                                                   |
| ------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/stock`                 | `inventory:read`                             | Location picker, tabs balances, batches, movements, variant filter. The unit cost column needs `inventory:costs`                                                                                                                                                                       |
| `/suppliers`             | `procurement:read`                           | List with search and archived toggle; the Add button needs `procurement:manage`                                                                                                                                                                                                        |
| `/suppliers/new`, `/$id` | `procurement:manage` (`new`); read for `$id` | Create; edit, archive, restore (read-only without `procurement:manage`)                                                                                                                                                                                                                |
| `/goods-receipts`        | `procurement:read`                           | List with status, location and supplier filters                                                                                                                                                                                                                                        |
| `/goods-receipts/new`    | `procurement:manage`                         | Draft form: supplier, location, lines                                                                                                                                                                                                                                                  |
| `/settings`              | `settings:manage` (owner)                    | Currency, country, time zone, default language; the currency is disabled with an explanation once locked ([guide](../modules/platform/guides/owner-settings.md))                                                                                                                       |
| `/monitoring`            | `monitoring:read` (owner)                    | State of the services with links, charts of Prometheus for `?range=`, alerts, local mail; each part loads and refreshes on its own ([guide](../modules/platform/guides/monitoring.md))                                                                                                 |
| `/goods-receipts/$id`    | `procurement:read`                           | Draft: edit, post, cancel (`procurement:manage`); posted and cancelled: read-only                                                                                                                                                                                                      |
| `/stock-transfers`       | `inventory:read`                             | List with status and location (either end) filters; the review queue is the status "awaiting review". Loss cost needs `inventory:costs`                                                                                                                                                |
| `/stock-transfers/new`   | `inventory:transfer`                         | Draft form: sender (the user's locations), receiver, note, lines                                                                                                                                                                                                                       |
| `/stock-transfers/$id`   | `inventory:read`                             | Draft: edit, ship, cancel for sender staff with `inventory:transfer`. Shipped: receive form (prefilled with the sent quantity, live "missing", confirm listing the missing pieces) for receiver staff. Received: close with a note for `inventory:transfer_close`. Otherwise read-only |
| `/stock-counts`          | `inventory:read`                             | List with status and location filters; shortage and surplus cost need `inventory:costs`                                                                                                                                                                                                |
| `/stock-counts/new`      | `inventory:count`                            | Draft form: location, note, lines; **Add all stock** fills the lines with every variant the location holds, counted left empty                                                                                                                                                         |
| `/stock-counts/$id`      | `inventory:read`                             | Draft (`inventory:count`): edit; after save each line shows expected and difference; post (confirm with totals) or cancel. Posted and cancelled: read-only                                                                                                                             |

Shared pieces for document screens (goods receipts, transfers and counts; write-offs and assemblies will reuse them): [`components/documents/`](../../apps/admin/src/components/documents/) holds the status badge (draft, posted, cancelled, shipped, received, closed), the variant picker and `DocumentError` (replaced `ReceiptError`; on `409 insufficient_stock` it lists the short lines, one per variant: available and needed); [`documents/`](../../apps/admin/src/documents/) holds helpers. Money is typed as `12,50` and parsed by `parseMoneyInput` from `@flower/i18n` into minor units of the network currency (`useCurrency()`); totals are summed as `bigint`. An empty "received at" means the time of posting. The product screen shows the selling price of each variant ("Not sold" for a master that is not sold) and the variant dialog and the new-product form take it, parsed by `parsePrice` (empty = no price, zero rejected); rules in [Prices](../modules/catalog/prices.md). `stockFailure` in [`server/failure.ts`](../../apps/admin/src/server/failure.ts) maps that 409 (ship, post) to `insufficientStock` with the lines from the API's `items`. `canAccessLocation` in `locations/accessible.ts` hides actions the user's locations do not allow (the API enforces it). `sourceHref` of the stock screen now opens goods receipts, transfers and counts. Staff guides: [prices](../modules/catalog/guides/prices.md), [stock](../modules/inventory/guides/stock.md), [suppliers](../modules/procurement/guides/suppliers.md), [goods receipts](../modules/procurement/guides/goods-receipts.md), [transfers](../modules/inventory/guides/transfers.md), [counts](../modules/inventory/guides/counts.md).

## Documentation section

`/docs` shows the repository's [`docs/`](../README.md) to staff: every signed-in user, no permission. Guide for staff: [Read the documentation](../modules/admin-ui/guides/docs.md). Issue: [#95](https://github.com/DevAgassi/flower-network/issues/95).

| Route     | What                                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/docs`   | Readable documents grouped by module (`MODULE_ORDER` in `docs/library.ts`), guides first; `?q=` searches on the server and lists matches with a snippet   |
| `/docs/$` | One document, e.g. `/docs/modules/inventory/guides/stock` (the path relative to `docs/` without `.md`); missing and unreadable both give "page not found" |

- **Bundled into the server.** [`server/docs.ts`](../../apps/admin/src/server/docs.ts) imports `docs/**/*.md` (not `_templates/`) with `import.meta.glob(..., { query: '?raw', eager: true })`. The text is in `.output/server` only; the browser bundle has none of it. The deployed server needs no `docs/` folder; a document change needs a new admin build.
- **Who reads what.** Each server function asks `GET /auth/me` for the role (the API validates the session), then `canRead`: the owner reads everything, other roles the documents whose `audience` lists them ([frontmatter](../README.md#frontmatter)). `listDocs` returns titles only, `getDoc` one body, `searchDocs` at most 50 matches; every word of the query must appear in the title or the text, title matches first.
- **Rendering.** [`components/markdown.tsx`](../../apps/admin/src/components/markdown.tsx): `react-markdown` with `remark-gfm` (tables, task lists) and `rehype-slug` (GitHub heading anchors), styled with Tailwind Typography (`prose`). Raw HTML is not rendered. Mermaid blocks show as code.
- **Links** ([`docs/links.ts`](../../apps/admin/src/docs/links.ts)): a relative link to a document opens `/docs/<path>` when the user may read it and is plain text otherwise; links to code and other repository files open GitHub (`REPOSITORY_URL`, branch `main`) in a new tab; `#anchor` stays in the page; protocols other than http, https and mailto render as text.
- **Help button.** The signed-in layout finds the section of the URL (`sectionOf`) and shows **Help** when its `guide` is in the user's index (`docsIndexQuery`, keyed by user id and role, 5 minutes stale time).
- **Invalid documents fail the build.** `library.ts` validates the frontmatter (`title`, folder-name `module`, known `kind` and `audience`). The `flower:validate-docs` plugin in [`vite.config.ts`](../../apps/admin/vite.config.ts) runs it over `docs/` at `vite build`; `library.spec.ts` runs it in `pnpm test`; `pnpm docs:check` checks the same values.
- **Turborepo.** [`apps/admin/turbo.json`](../../apps/admin/turbo.json) adds `$TURBO_ROOT$/docs/**` to the inputs of `build` and `test`, so a document change is never served from a cached build ([journal](../modules/admin-ui/journal.md)).

## Editing documents

`/docs/edit/<path>` changes the text of a document and opens a pull request. Permission `docs:edit` (owner, admin), only for documents the user may read. Guide: [Correct a document](../modules/admin-ui/guides/edit-docs.md). Why it works this way: [ADR-18](../decisions/ADR-018-docs-editing.md).

- **Switched by `DOCS_EDITING`** ([configuration](../modules/platform/configuration.md#variables)): `none` (default) hides the **Edit** button and refuses the calls, `fake` keeps proposals in memory for development, `github` needs a token and a repository. Create the token on GitHub under **Settings → Developer settings → Fine-grained tokens**: only this repository, **Contents** and **Pull requests** read and write.
- **Rules** are in [`docs-editing/editing.ts`](../../apps/admin/src/server/docs-editing/editing.ts), without a framework. The audience is checked on the bundled document and on the current file of the base branch. A save carries the blob id the editor started from; another id on the base branch gives `changed`.
- **Branch** `docs-edit/<path>/<hash>`: the hash covers the path, the blob id and the text. A save looks for the pull request of its branch first, so a repeated save returns the existing one, also a declined one. The exception is a merged change that was reverted (the document has the old blob id again): it gets a new branch and a new pull request.
- **GitHub calls** ([`github-repository.ts`](../../apps/admin/src/server/docs-editing/github-repository.ts)): tree, commit, branch, pull request, all on top of the commit the file was read at. A failure before the branch leaves nothing visible; one after it is finished by the next save. A pull request from a fork never counts as ours.
- **Formatting.** The server runs Prettier (standalone build) with the options of `.prettierrc`, so the change passes `format:check`. `format.spec.ts` checks that it leaves every document of the repository as it is.
- **Log.** `docs_edit_proposed` has the path, the staff id and the pull request number; the pull request itself does not name the author. `docs_edit_failed` has the reason, e.g. `GitHub answered 401` when the token has expired.
- **The editor** must not lose typed text. The route has no loader, because `router.invalidate()` (switching the language) would run it again and an error would replace the page. The form calls the server functions without `useServerFn`, so an expired session shows a message with a link to sign in in a new tab instead of a redirect. Leaving with unsent text asks first ([journal](../modules/admin-ui/journal.md)).

## Product photos

The product page (`/products/$id`) has a **Photos** card ([`product-photos.tsx`](../../apps/admin/src/components/product-photos.tsx)); the list (`/products`) shows the first photo as a 40 px thumbnail. Both are part of the products screens, so the card needs `catalog:manage` like the rest of the edit forms. Staff steps: [Manage product photos](../modules/catalog/guides/photos.md); API: [Product photos](../modules/catalog/media.md).

- **Server functions** ([`product-media.functions.ts`](../../apps/admin/src/server/product-media.functions.ts)): `uploadProductPhoto`, `updateProductPhoto`, `reorderProductPhotos`, `deleteProductPhoto`. The upload takes a `FormData` (`productId`, `file`, `alt?`, `variantId?`), checks it with zod and forwards the file to the API as multipart through a `bodySerializer`.
- **One file per call.** The card sends the picked files one after another, each with its own status (waiting, uploading, uploaded, failed).
- **Pre-checks** ([`photo-files.ts`](../../apps/admin/src/catalog/photo-files.ts)): type (JPEG, PNG, WebP) and size (15 MB) are checked in the browser only to save the transfer; the API decides.
- **Errors:** a `400` with `code` `unsupported_image`, `image_too_large` or `media_limit_reached` is mapped by `mediaFailure` to a translated message (en, uk).
- **Reorder** moves a photo left or right and sends the whole order; alt text and the variant ("shown for") are saved per photo.

## Router preload

`defaultPreload: 'intent'` in [`router.tsx`](../../apps/admin/src/router.tsx): hovering a link loads its route. The router keeps preloaded data for its default 30 s. `defaultPreloadStaleTime: 0` (from the Start + Query template) is not set: our loaders call server functions directly, not through TanStack Query, so nothing would cache the preload and every hover would refetch ([journal](../modules/admin-ui/journal.md)). Mutations call `router.invalidate()`, which drops the cache.

## Rules

- `server/*` and `env.server.ts` are never imported from client code; components call server functions only.
- A server function maps expected API failures to typed results (`{ ok: false, error }`); anything unexpected throws and the route shows an error screen.
- Server functions of the catalog drop `publicMetadata` and `privateMetadata` from products and variants. TanStack server-function serialization rejects `Record<string, unknown>`, and it keeps private data out of the browser; the admin does not edit metadata.
- Imports inside the app use the `#/` alias for `src/`.
- Frontends call the API only through `@flower/api-client` ([API contract](../modules/platform/api-contract.md)).

## Scripts

| Script (`pnpm --filter @flower/admin …`) | What it does                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| `dev`                                    | Vite dev server on port 3002                                            |
| `build`                                  | Builds to `.output/` and prerenders the shell                           |
| `start`                                  | Runs `.output/server/index.mjs` in production mode                      |
| `lint` / `typecheck`                     | oxlint / tsc                                                            |
| `test`                                   | Vitest (cookie helpers, navigation, catalogs, docs library and editing) |

`vitest.config.ts` is separate from `vite.config.ts`: it loads no Start or Nitro plugins. At build, `vite.config.ts` sets `API_URL` to a placeholder only so the prerender can start; the value is not in the output ([journal](../modules/admin-ui/journal.md)).

## Localization

UI texts live in `messages/<locale>.json` (next to `src/`), with the same rules as the storefront: English is the source, other catalogs may miss keys, `catalog.spec.ts` checks them, and the server exits at start if a configured locale has no catalog. The locale comes from `users.locale`, then the `locale` cookie, `Accept-Language` and `DEFAULT_LOCALE`; the switcher saves it with `PATCH /auth/me` when signed in. Details: [Localization](../modules/platform/localization.md).

Environment variables (`API_URL`, `LOCALES`, `DEFAULT_LOCALE`, the same as the storefront, and `DOCS_*` for [editing documents](#editing-documents); the time zone and currency come from [network settings](../modules/platform/settings.md)): [Configuration](../modules/platform/configuration.md#variables).
