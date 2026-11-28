---
title: Admin
module: apps
kind: reference
audience: [developer]
---

# Admin (`apps/admin`)

TanStack Start 1 on Vite with Nitro 3: the staff admin panel, and later the florist POS ([ADR-14](../../init.md)). It is a separate app from the storefront ([Web](web.md)), so a storefront overload or deploy never takes the admin and the till down, and the admin can be closed off on its own (subdomain, VPN). Tailwind CSS 4, shadcn/ui components, TanStack Query and Router. Module: [admin-ui](../modules/admin-ui/README.md).

## SPA mode with its own server

Start runs with `spa.enabled`: pages render in the browser and the HTML shell is prerendered at build. The app still has a server (Nitro) for **server functions**. They hold the session token, so the browser never sees it and never calls the API directly. Flow: browser → server function → API with `Authorization: Bearer` and `X-Forwarded-For`.

## Source layout

```
src/
  routes/
    __root.tsx              document shell only: no loader (see the journal)
    _app.tsx                pathless layout: loads the session and i18n, wraps the i18n provider
    _app/login.tsx          sign-in page
    _app/_authed.tsx        pathless layout: needs a session; sidebar, account menu, sign-out
    _app/_authed/index.tsx  home: sections the user may open
    _app/_authed/staff.tsx, staff/index.tsx, staff/new.tsx, staff/$id.tsx   staff screens
    _app/_authed/$.tsx      splat: unknown URL inside the layout -> "page not found"
    routeTree.gen.ts        generated; do not edit
  server/                   server only; imported from server functions, never from components
    session.ts              pure helpers: cookie name and options, X-Forwarded-For (unit-tested)
    api.ts                  requestApi, session cookie read/save/clear, onUnauthorized
    auth-middleware.ts      authMiddleware: no cookie -> redirect to /login; else context.api
    auth.functions.ts       getSession, login, logout, setLocale
    staff.functions.ts      list, get, create, update, reset password, location options
  navigation.ts             navigation items and the permission each needs
  lib/require-permission.ts route guard
  staff/permissions.ts      client mirror of the staff rules (hides what the API would refuse)
  session.ts                sessionQuery (TanStack Query)
  components/               shared UI (ui/ = shadcn), language switcher, password dialog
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

## Navigation and permissions

[`navigation.ts`](../../apps/admin/src/navigation.ts) lists the items; `GET /auth/me` returns `permissions`, and items whose permission the user lacks are not shown. To add a screen:

1. Create the route under `routes/_app/_authed/`.
2. Add an entry to `NAV_ITEMS` with `to`, `labelKey` (a key in the `nav` namespace), `icon` and `permission` (no permission = every signed-in user). Extend the `to` and `labelKey` unions.
3. In the route add `beforeLoad: ({ context }) => requirePermission(context, '<area:action>')`. Without the permission the user sees a "no access" page at the **same URL** (a `notFound` with a reason, rendered by `RouteNotFound`).
4. Add the label to the catalogs.

This is convenience only: the API enforces every permission itself ([Roles](../modules/identity/roles.md)).

## Rules

- `server/*` and `env.server.ts` are never imported from client code; components call server functions only.
- A server function maps expected API failures to typed results (`{ ok: false, error }`); anything unexpected throws and the route shows an error screen.
- Imports inside the app use the `#/` alias for `src/`.
- Frontends call the API only through `@flower/api-client` ([API contract](../modules/platform/api-contract.md)).

## Scripts

| Script (`pnpm --filter @flower/admin …`) | What it does                                  |
| ---------------------------------------- | --------------------------------------------- |
| `dev`                                    | Vite dev server on port 3002                  |
| `build`                                  | Builds to `.output/` and prerenders the shell |
| `start`                                  | Runs `.output/server/index.mjs` in production |
| `lint` / `typecheck`                     | oxlint / tsc                                  |
| `test`                                   | Vitest (cookie helpers, navigation, catalogs) |

`vitest.config.ts` is separate from `vite.config.ts`: it loads no Start or Nitro plugins. At build, `vite.config.ts` sets `API_URL` to a placeholder only so the prerender can start; the value is not in the output ([journal](../modules/admin-ui/journal.md)).

## Localization

UI texts live in `messages/<locale>.json` (next to `src/`), with the same rules as the storefront: English is the source, other catalogs may miss keys, `catalog.spec.ts` checks them, and the server exits at start if a configured locale has no catalog. The locale comes from `users.locale`, then the `locale` cookie, `Accept-Language` and `DEFAULT_LOCALE`; the switcher saves it with `PATCH /auth/me` when signed in. Details: [Localization](../modules/platform/localization.md).

Environment variables (`API_URL`, `LOCALES`, `DEFAULT_LOCALE`, `TIME_ZONE`, the same as the storefront): [Configuration](../modules/platform/configuration.md#variables).
