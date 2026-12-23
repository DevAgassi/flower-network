---
title: Admin UI journal
module: admin-ui
kind: journal
audience: [developer]
---

# Admin UI journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### The built admin answered 500 when the API was down

- **When:** 2026-12-23 · PLT-10 (#81), found by the health check of the container
- **Symptom:** `pnpm start` of the admin without the API: every page is `500`. In `pnpm dev` the same page opens and says that the server does not answer.
- **Cause:** with `spa.enabled` the prerendered shell is made at build, but the built server does not serve it: it renders the page again on every request, and the root loader calls the API. TanStack Start answers with the shell only when `TSS_SHELL=true` is set for the process. `vite dev` sets it; a built server does not.
- **Fix:** `TSS_SHELL=true` in the `start` script and in the image. Checked without an API: `/`, `/login` and `/orders` are `200`.
- **Lesson:** test the built app without the services behind it; the dev server hides the difference.

### The shell was missing in an image without any error

- **When:** 2026-12-23 · PLT-10 (#81)
- **Symptom:** the build of the admin in Docker succeeded, but the page was not prerendered.
- **Cause:** for the prerender Vite starts its preview server on `localhost`, which in the container was `::1`, and the build asked `127.0.0.1`. The failed request does not fail the build.
- **Fix:** `preview.host: '127.0.0.1'` in [`vite.config.ts`](../../../apps/admin/vite.config.ts).
- **Lesson:** use `127.0.0.1` between processes of one machine, not `localhost`.

### Switching the language could destroy unsent text

- **When:** 2026-12-23 · ADM-05 (#114), found in review
- **Symptom:** in the documentation editor, with GitHub down, a switch of the language would have replaced the editor by the error page. The typed text would be gone, and the question "Leave without sending?" would not appear, because nothing navigates.
- **Cause:** the switcher calls `router.invalidate()`, which runs the loaders of the open route again, also with `staleTime: Infinity`. A loader that fails replaces the component.
- **Fix:** [`docs/edit.$.tsx`](../../../apps/admin/src/routes/_app/_authed/docs/edit.$.tsx) has no loader; the draft comes from `useQuery`, which nothing invalidates.
- **Lesson:** a page that holds long unsent text must not depend on a loader that calls an outside service.

### A save hung after the session had expired

- **When:** 2026-12-23 · ADM-05 (#114), found in review
- **Symptom:** the session expires, the user presses **Send for review**, then **Back** in "Leave without sending?". The button would stay on "Sending…" and the text read-only for good.
- **Cause:** `useServerFn` follows a redirect to `/login` with `router.navigate`. `useBlocker` stops that navigation, and the promise of a stopped navigation does not settle.
- **Fix:** [`doc-editor.tsx`](../../../apps/admin/src/components/doc-editor.tsx) calls its server functions directly, recognises the redirect with `isRedirect` and offers to sign in in a new tab.
- **Lesson:** do not combine `useServerFn` with `useBlocker` on the same page; handle the redirect in the form.

### "No QueryClient set" from the Query devtools panel

- **When:** 2026-11-30 · found during CRT-01 (#54)
- **Symptom:** in development the browser console showed `Error: No QueryClient set, use QueryClientProvider to set one` in `<ReactQueryDevtoolsPanel>`, caught by the root error boundary.
- **Cause:** [`__root.tsx`](../../../apps/admin/src/routes/__root.tsx) rendered `<TanStackDevtools>` next to `<QueryClientProvider>`, not inside it. The devtools mount their plugin panels with React portals, which keep the React context of where they are rendered — outside the provider there was no client.
- **Fix:** moved `<TanStackDevtools>` inside `<QueryClientProvider>`.
- **Lesson:** a component that reads a context (devtools panels included) must sit inside its provider, even when it is drawn elsewhere on the page through a portal.

### A changed document would have been served from Turborepo's cache

- **When:** 2026-11-29 · ADM-04 (#95)
- **Symptom:** found while designing the documentation section: `turbo run build --dry=json` listed only files of `apps/admin` as inputs of `@flower/admin#build`. Editing a file in `docs/` would replay the cached build, and the admin would keep showing the old text (or pass `pnpm test` against old docs).
- **Cause:** the admin bundles `docs/**/*.md` from outside its package with `import.meta.glob`. Turborepo hashes only the package's own files by default; it does not follow imports.
- **Fix:** [`apps/admin/turbo.json`](../../../apps/admin/turbo.json) extends the root config and adds `$TURBO_ROOT$/docs/**` to the inputs of `build` and `test`.
- **Lesson:** when a package reads files outside its folder (glob, `fs`, `?raw`), declare them as Turborepo inputs and check with `--dry=json`.

### Hovering a link refetched its page every time

- **When:** 2026-11-29 · ADM-03 (#50)
- **Symptom:** the owner saw a server-function request in DevTools on every hover over a home-page card or navigation link.
- **Cause:** [`router.tsx`](../../../apps/admin/src/router.tsx) had `defaultPreloadStaleTime: 0` from the TanStack Start + Query template, meant for loaders that read through `queryClient.ensureQueryData`. Our loaders call server functions directly, so nothing cached the preload.
- **Fix:** removed the option. The router keeps preloaded data for its default 30 s; mutations already call `router.invalidate()`, which drops it.
- **Lesson:** set `defaultPreloadStaleTime: 0` only together with loaders backed by an external cache.

### "Two children with the same key" on the product page

- **When:** 2026-11-29 · CAT-06 (#39)
- **Symptom:** the browser console repeated React's "Encountered two children with the same key" on every product page; the page itself worked.
- **Cause:** the option types and categories cards were siblings with the same `key={product.id}` (used to reset their state per product). React keys must be unique among siblings, whatever the component type.
- **Fix:** each card on [`products/$id.tsx`](../../../apps/admin/src/routes/_app/_authed/products/$id.tsx) prefixes its key (`option-types:`, `taxons:`, `composition:`). The composition card also keys on the sellable variant ids, so its state resets when the selected variant stops being sellable.
- **Lesson:** a reset key on a sibling needs a prefix; watch the console during the browser smoke test.

### A midnight closing time showed an empty field

- **When:** 2026-11-28 · ADM-02 (#49)
- **Symptom:** a location stored with Monday 10:00–24:00 showed an empty closing field and could not be saved without retyping it.
- **Cause:** `<input type="time">` accepts 00:00–23:59 only and blanks `24:00`.
- **Fix:** the hours form writes a midnight close as `00:00` and converts it to and from the API's `24:00` ([`hours.ts`](../../../apps/admin/src/locations/hours.ts)); the hint says "Closing at 00:00 means midnight".
- **Lesson:** check that a native input can display every value the API stores.

### Typecheck failed on a server function returning a product

- **When:** 2026-11-28 · ADM-02 (#49)
- **Symptom:** `tsc` failed on a server function that returned `Product`.
- **Cause:** TanStack Start server functions require serializable return types; `Record<string, unknown>` (the metadata fields) is rejected.
- **Fix:** [`products.functions.ts`](../../../apps/admin/src/server/products.functions.ts) maps API objects to admin types without `publicMetadata` and `privateMetadata`.
- **Lesson:** shape server-function results to what the screen needs.

### A second copy of the TanStack Start graph in the lockfile

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** adding `apps/admin` added about 2000 lines to `pnpm-lock.yaml`.
- **Cause:** `apps/admin` resolves `@tanstack/react-start` with the optional peer `supports-color@10.2.2`, while `apps/web` gets `7.2.0`, so pnpm keeps a second copy of the whole TanStack Start dependency graph. `pnpm dedupe` does not merge it.
- **Fix:** none; it is harmless (a larger lockfile and install, no behaviour change).
- **Lesson:** a big lockfile diff after adding an app can be a peer-resolution split, not a mistake. Check it before trying to "fix" it.

### Login limit per IP would lock every staff member out

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** found in design: the API allows 20 failed logins per IP in 15 minutes. Behind the admin server every staff member has the admin server's IP, so 20 typos across the network would block everyone.
- **Cause:** `request.ip` was the socket peer, which is the admin server for every request.
- **Fix:** the admin appends the address it received the request from to `X-Forwarded-For` ([`session.ts`](../../../apps/admin/src/server/session.ts)). The API has `TRUST_PROXY` (Express `trust proxy`, see [`trust-proxy.ts`](../../../apps/api/src/http/trust-proxy.ts) and [Configuration](../platform/configuration.md#variables)), so `request.ip` is the browser's address only through listed proxies. Hop counts, `true`/`false` and `/0` subnets are rejected, because they make a forged header trusted.
- **Lesson:** a limit keyed by IP needs the real client address; trust a forwarded header only from named proxies. In development everything is loopback, so every client resolves to `::1`; production must list the admin server's (and any reverse proxy's) addresses.

### Deleting a `__Host-` cookie did nothing

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** after sign-out or a 401 in production the browser kept the session cookie.
- **Cause:** a `__Host-` cookie is accepted, and so deleted, only with `Secure` and `Path=/`. A delete without those attributes is ignored.
- **Fix:** `clearSessionToken` in [`api.ts`](../../../apps/admin/src/server/api.ts) passes the same attributes as when the cookie was set (without `maxAge`).
- **Lesson:** delete a cookie with the attributes it was set with.

### Possible redirect loop between `/login` and `/`

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** found in design: a server function gets 401 and redirects to `/login` while the cached session still says "signed in"; `/login` then sends a signed-in user to `/`, which loads data, gets 401 again, and so on.
- **Cause:** the cached session (5 minutes) outlives the real one.
- **Fix:** `/login` always fetches the session with `staleTime: 0`; sign-out removes the cached query ([`login.tsx`](../../../apps/admin/src/routes/_app/login.tsx), [`_authed.tsx`](../../../apps/admin/src/routes/_app/_authed.tsx)).
- **Lesson:** a page that redirects on "already signed in" must check the real state, not a cache.

### Login or a language change did not refresh the session

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** after signing in or changing the language, the old session and texts stayed.
- **Cause:** `queryClient.ensureQueryData` returns cached data even after `invalidateQueries`.
- **Fix:** [`_app.tsx`](../../../apps/admin/src/routes/_app.tsx) uses `fetchQuery`, which refetches an invalidated or stale query and reuses a fresh one.
- **Lesson:** use `fetchQuery` in a route's `beforeLoad` or `loader` when the data can be invalidated.

### `vite build` failed with "API_URL is required in production"

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** the build exited at the prerender step with `API_URL is required in production`.
- **Cause:** the prerender runs an in-process preview server in production mode, which runs `validate-env`.
- **Fix:** [`vite.config.ts`](../../../apps/admin/vite.config.ts) sets `process.env.API_URL ??= 'http://localhost:3001'` only when `command === 'build'`. The value is not baked into the output; the running server reads its own `API_URL`.
- **Lesson:** a build step that starts the server needs its environment; set a placeholder for the build only.

### The root loader ran at build time

- **When:** 2026-11-28 · ADM-01 (#48)
- **Symptom:** a loader in the root route that called the server or the API would have run during `vite build`.
- **Cause:** the SPA shell prerender runs the **root** route's `loader`, `beforeLoad` and `head` (in router-core `load-server`, in shell mode only the root route loads).
- **Fix:** [`__root.tsx`](../../../apps/admin/src/routes/__root.tsx) has no loader. The session and i18n load in the pathless `_app` route, whose `head` handles a missing session.
- **Lesson:** keep the root route of an SPA-mode app free of data loading; put it in a child layout.

### Searching in the product picker saved the document

- **When:** 2026-11-29 · ADM-07 (#141)
- **Symptom:** on a write-off draft, clicking "Search" in the "Add product" dialog closed it and saved the draft with the lines it had; the second line was never added. Goods receipts, transfers and counts had the same latent bug since ADM-03.
- **Cause:** the dialog content renders in a portal, outside the document's `<form>` in the DOM, but React synthetic events bubble through the component tree. The picker's search form called `preventDefault()` only, so its `submit` reached the document form's `onSubmit`.
- **Fix:** [`variant-picker.tsx`](../../../apps/admin/src/components/documents/variant-picker.tsx) also calls `event.stopPropagation()` in its search handler.
- **Lesson:** a form inside a dialog that a parent form renders is still "nested" for React; stop the propagation of its submit.
