# Recipe: admin screen

Reference: the suppliers section — `apps/admin/src/routes/_app/_authed/suppliers.tsx` (layout + permission), `suppliers/index.tsx` (list with search params and infinite query), `suppliers/new.tsx`, `suppliers/$id.tsx`, server functions `apps/admin/src/server/suppliers.functions.ts`, pure helpers with specs `apps/admin/src/suppliers/payload.ts`. Larger forms: `apps/admin/src/server/promotions.functions.ts` and `routes/_app/_authed/promotions/`. Frontend is functional scaffolding until a design exists: reuse `#/components/ui/*`, no visual work.

## Pieces

1. **Server functions** `apps/admin/src/server/<area>.functions.ts` — the only place that calls the API (the session cookie lives on the server):

   ```ts
   import type { ApiSchemas } from '@flower/api-client';
   import { createServerFn } from '@tanstack/react-start';
   import { z } from 'zod';
   import { onUnauthorized } from './api';
   import { authMiddleware } from './auth-middleware';
   import { type Failure, failure } from './failure';

   export type Supplier = ApiSchemas['Supplier'];

   export const listSuppliers = createServerFn({ method: 'GET' })
     .middleware([authMiddleware])
     .validator(
       z.object({ q: z.string().optional(), cursor: z.uuid().optional() }),
     )
     .handler(async ({ context, data }) => {
       const { data: page, response } = await context.api.GET('/suppliers', {
         params: { query: data },
       });
       if (page) return page;
       onUnauthorized(response);
       throw new Error(`API responded ${response.status}`);
     });

   export const createSupplier = createServerFn({ method: 'POST' })
     .middleware([authMiddleware])
     .validator(bodySchema) // mirrors the API contract
     .handler(
       async ({
         context,
         data: body,
       }): Promise<{ ok: true; supplier: Supplier } | Failure> => {
         const { data, response } = await context.api.POST('/suppliers', {
           body,
         });
         if (!data) return failure(response); // 4xx → translated message on the form
         return { ok: true, supplier: data };
       },
     );
   ```

   Reads throw (the route's error component shows them); writes return `Failure` for the form. A 404 read returns `null`. Shared server-only helpers go in `*.server.ts`, never exported from `*.functions.ts` (the client build would pull server env).

2. **Layout route** `routes/_app/_authed/<area>.tsx`: `beforeLoad: ({ context }) => requirePermission(context, '<area>:read')`, `notFoundComponent: RouteNotFound`, `component: Outlet`. Actions needing more check `me.permissions.includes('<area>:manage')` in the page.

3. **Pages** `routes/_app/_authed/<area>/index.tsx`, `new.tsx`, `$id.tsx`: `validateSearch` with a zod schema whose fields `.catch(undefined)` (a rejected value must become `undefined`, not be omitted); data through `useServerFn` + TanStack Query (`useInfiniteQuery` with `nextCursor` for lists); search params drive filters (`navigate({ search: … })`), so a reload keeps them.

4. **Menu** `apps/admin/src/navigation.ts`: an entry with `to`, `labelKey`, `descriptionKey`, `icon` (lucide), `permission`, `guide` (the staff guide path under `docs/`). Its spec checks the keys.

5. **Messages** `apps/admin/messages/en.json` (English is the source) — then the `translator` agent writes `uk.json`. `pnpm --filter @flower/admin test` runs `src/i18n/catalog.spec.ts` (unknown keys, broken placeholders); the translator has no shell, so the caller runs it. Ukrainian grammar of placeholders (`на {day}` needs the accusative) is checked by the caller.

6. **Pure helpers** (payload building, money parsing with `parseCost`/`parsePrice`, labels) in `apps/admin/src/<area>/*.ts` with `*.spec.ts`. Money shown with `useCurrency()`.

7. **Staff guide** `docs/modules/<module>/guides/<task>.md` per role, linked from the menu entry's `guide`.

## Smoke test

Browser checks go to the `smoke-tester` agent with numbered flows and expected results; it builds on `scripts/smoke/kit.mjs` (login per role, labels by message key in both locales, progress log).
