---
title: 'ADR-14: The admin is a separate app, apps/admin'
module: architecture
kind: reference
audience: [developer]
---

# ADR-14: The admin is a separate app, apps/admin

- **Status:** accepted
- **Date:** 2026-11-21
- **Feature:** ADM-01

## Context

The first plan put the storefront, the `/admin` panel and the `/pos` counter in one TanStack Start app. Their needs differ: the storefront needs SSR, SEO, CDN caching and scaling for shoppers. The admin and the counter do not, but they must work when the storefront is overloaded or down, and they should be closed separately (a subdomain, a VPN).

## Decision

1. Two frontend apps: `apps/web` is the storefront only; `apps/admin` is the admin panel and the POS counter `/pos` (the same staff and login). Each is its own process and deploy.
2. `apps/admin` is TanStack Start without SSR of pages (SPA mode), but with its own server: server functions keep the session token in an httpOnly cookie (the browser never sees it) and serve the `docs/` documentation filtered by role (ADM-04), so no separate documentation API is needed.
3. Shared code goes into `packages/*`: `@flower/api-client`, and UI components (`@flower/ui`, when both apps need them). There is still one backend (`apps/api`).
4. The split is done at once in ADM-01, while the admin does not exist yet: untangling routes, cookies and components later costs more.

## Consequences

One more process in `pnpm dev`, CI and Docker images (`turbo prune admin --docker`). A storefront failure or deploy does not touch the admin, and the reverse. Details: [Admin app](../apps/admin.md), [Web app](../apps/web.md).
