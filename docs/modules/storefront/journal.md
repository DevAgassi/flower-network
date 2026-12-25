---
title: Storefront journal
module: storefront
kind: journal
audience: [developer]
---

# Storefront journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### The delivery cost stood twice in the summary of an order

- **When:** 2026-12-25 · STF-08 (#253); there since STF-03
- **Symptom:** a courier order listed "Delivery 80 ₴" (always in English) and "Доставка 80 ₴"; the total was right.
- **Cause:** the delivery cost of an order is also an adjustment with the source `shipping`. The page listed all adjustments and the cost of the shipment.
- **Fix:** `getGuestOrder` leaves out `shipping` adjustments.
- **Lesson:** look at a paid courier order too, not only at a pickup, where the cost is zero.

### A class of its own that was also a colour

- **When:** 2026-12-25 · STF-08 (#253)
- **Symptom:** a utility `text-field` for form inputs made their text light grey.
- **Cause:** Tailwind generates `text-<token>` for every colour, and there is a token `--color-field`. Both rules applied. In the same way `text-berry` after `buttonClass.plain` changed nothing: of two classes with one property the order in the stylesheet decides, not the order in `className`.
- **Fix:** the utility is `form-field`; a red button is `buttonClass.danger`, not `plain` with extra classes.
- **Lesson:** a utility is not named `<prefix>-<token>`, and a class does not override another one of the same property: make a variant.

### A button lost its name while it was working

- **When:** 2026-12-25 · STF-08 (#253)
- **Symptom:** a test by the role and name did not find a button that showed its progress.
- **Cause:** the text inside was a `role="status"`, and a name is not taken from a live region.
- **Fix:** the status stands beside the button.
- **Lesson:** no live region inside a control.

### A bad value in the address of a listing gave a 500

- **When:** 2026-12-24 · STF-10 (#259); there since STF-01
- **Symptom:** `/uk/products?cursor=x`, `?options=nope` and `?q=a` showed the error page, although `parseListingSearch` drops such values and its unit tests passed.
- **Cause:** the router lays the result of `validateSearch` over the raw search. A key the function leaves out is not removed, so the loader got the raw value and the server function refused it. The sign-in page already had a comment about this; the listings did not follow it.
- **Fix:** the listing routes use `validateListingSearch` in [`catalog-paths.ts`](../../../apps/web/src/catalog/catalog-paths.ts), which returns every key, `undefined` for a dropped one. The type of `NO_SEARCH` fails to compile when a new param is forgotten.
- **Lesson:** `validateSearch` returns all its keys, always. Check a bad address in the browser, not only in the unit test of the parser.

### The remembered store survived a quick Back

- **When:** 2026-12-24 · STF-09 (#257)
- **Symptom:** a store chosen in the header, then Back at once: the page showed all stores again, but the next category opened with that store.
- **Cause:** the memory followed the route match on the screen, and a match changes only when its loader is done. A Back before the products came went from "all stores" to "all stores", so nothing noticed the choice in between.
- **Fix:** [`use-chosen-store.ts`](../../../apps/web/src/catalog/use-chosen-store.ts) follows `useLocation()`, which changes with the address.
- **Lesson:** state that mirrors the URL follows the location; the match is for what the page shows. Try Back before the loader has finished.

### Server functions had no CSRF check

- **When:** 2026-12-24 · STF-05 (#250), from a warning in the dev log
- **Symptom:** TanStack Start warned that server functions run without CSRF protection. A POST with `Sec-Fetch-Site: cross-site` reached the handler of the storefront; the admin answered `403` to the same request.
- **Cause:** the framework adds its CSRF middleware only to an app that has no `start.ts`. The storefront got that file in STF-04 for the outage middleware, and the default went away. The session cookies are `SameSite=Lax`, which kept them out of such requests.
- **Fix:** [`start.ts`](../../../apps/web/src/start.ts) registers `createCsrfMiddleware` for server functions and compares `Origin` with `SITE_URL`. The comparison is a `createServerOnlyFn`: `start.ts` is also part of the browser bundle, and the build refuses an import of `env.server.ts` there.
- **Lesson:** a file that configures a framework may replace its defaults, not add to them. Read what the default was before creating one.

### A page came back with the data of the last visit

- **When:** 2026-12-22 · IAM-06 (#184)
- **Symptom:** after leaving the account page and returning by a link, a deleted address was listed again; after a sign-out, checkout could still show the fields and the address book of the previous customer.
- **Cause:** the router keeps the loader data of a left route for five minutes. On the next visit it renders that data at once and reloads in the background, but the forms copy loader data into `useState`, which ignores the fresh result.
- **Fix:** `loader: { staleReloadMode: 'blocking', handler }` on [checkout](../../../apps/web/src/routes/$locale/checkout.tsx) and [account](../../../apps/web/src/routes/$locale/account/index.tsx): the page renders only after its loader has run again.
- **Lesson:** a route with personal data, or one that starts `useState` from loader data, needs a blocking reload. Opening the page by its URL does not show the problem: test it with links inside the application.

### The API read timeout never fired

- **When:** 2026-12-12 · STF-04 (#193)
- **Symptom:** a GET to a hung API did not fail after 10 s, so the page stayed loading instead of showing the outage page.
- **Cause:** the timeout was `AbortSignal.timeout` combined with the request signal by `AbortSignal.any`. A timeout signal that only other signals refer to can be garbage-collected before it fires.
- **Fix:** one `AbortController` kept reachable by an `unref`'d `setTimeout`, which forwards the request signal ([`api.server.ts`](../../../apps/web/src/lib/api.server.ts)).
- **Lesson:** keep a timeout signal reachable from a timer you own. Review then found the same timeout did not cover the body: openapi-fetch reads it outside its error handling, so a body stalling after the headers surfaced as a bare `AbortError` (a `500`). The middleware now reads the body itself under the timer and clears the timer after it.

### Try again threw before the page came back

- **When:** 2026-12-12 · STF-04 (#193)
- **Symptom:** on the outage page, **Try again** with the API back logged `Cannot destructure property 'page' of 'Route.useLoaderData(...)' as it is undefined`, then the page rendered.
- **Cause:** the button called the error boundary's `reset()` and then `router.invalidate()`. `reset()` re-rendered the route at once, before the loaders had new data.
- **Fix:** only `router.invalidate()`: it reruns the loaders and resets the boundary when they finish ([`error-page.tsx`](../../../apps/web/src/components/error-page.tsx)).
- **Lesson:** in a TanStack Router `errorComponent`, retry with `router.invalidate()` alone.

### Exporting a helper from a server-functions file broke the client build

- **When:** 2026-12-03 · STF-03 (#60)
- **Symptom:** the client build failed with an import-protection error on `env.server` after `moneyFormatter` was exported from `catalog.functions.ts` and imported by another server-functions file.
- **Cause:** TanStack Start keeps server-function files importable from client code (it replaces the handlers with RPC stubs), so every other export keeps its imports, here `env.server`, in the client graph.
- **Fix:** moved the helper to [`i18n/money.server.ts`](../../../apps/web/src/i18n/money.server.ts).
- **Lesson:** shared server-only helpers go in `*.server.ts` files, never exported from `*.functions.ts`.

### Hydration mismatch on every `/uk` page with a price

- **When:** 2026-11-30 · STF-01 (#52)
- **Symptom:** the browser console on `/uk/…` pages: "Hydration failed because the server rendered text didn't match the client"; `/en/…` pages were clean.
- **Cause:** prices were formatted with `Intl.NumberFormat` on both sides. Node (ICU 78) prints `uk` UAH as `167,00 ₴`, Chrome as `167,00 грн`: the CLDR data differs. `en` prints the code `UAH` in both, so it hid the problem.
- **Fix:** the server functions in [`catalog.functions.ts`](../../../apps/web/src/catalog/catalog.functions.ts) return `priceMinText` / `priceText`; components render that text. Client navigation calls the same server functions, so every page shows the server's format.
- **Lesson:** in SSR, CLDR-dependent text (currency, units, display names) must be produced on one side only. Test SSR pages in every locale in a real browser, not only with curl.

### Head translator typed every key as `never`

- **When:** 2026-11-30 · STF-01 (#52)
- **Symptom:** `createTranslator({ locale, messages })` in `head` functions rejected every key.
- **Cause:** `I18nState.messages` is the generic `Messages` type, so use-intl cannot derive keys. React's `useTranslations` gets them from the `AppConfig` augmentation instead.
- **Fix:** `translatorOf` casts the merged catalog to `EnglishMessages` (catalogs are merged over English, so the keys exist) in [`locale-data.ts`](../../../apps/web/src/catalog/locale-data.ts).
- **Lesson:** outside React, pass a typed catalog to `createTranslator`.

### Sign-in `redirect` kept the unsanitized value

- **When:** 2026-12-04 · IAM-03 (#67)
- **Symptom:** after signing in from `/uk/account/sign-in?redirect=//evil.example` the browser landed on `/evil.example` of the storefront, although `validateSearch` drops anything starting with `//`.
- **Cause:** TanStack Router merges a route's `validateSearch` result over the search of its parents, and the root route has no `validateSearch`, so it carries the raw query. Leaving the key out of the result kept the raw value; `useSearch()` returned it.
- **Fix:** [`sign-in.tsx`](../../../apps/web/src/routes/$locale/account/sign-in.tsx) always returns the key (`undefined` when unsafe) and checks the value again before `navigate`.
- **Lesson:** a `validateSearch` that rejects a value must return the key as `undefined`, never omit it. Check redirect targets where they are used, too.

### Sign-in confirm page called every link invalid in development

- **When:** 2026-12-04 · IAM-03 (#67)
- **Symptom:** in `pnpm dev`, opening a valid sign-in link showed "The link is invalid or has expired" at once.
- **Cause:** React StrictMode runs effects twice in development. The first run read the token from the fragment and removed the fragment with `history.replaceState`; the second run found no fragment and marked the link invalid.
- **Fix:** the effect in [`sign-in_.confirm.tsx`](../../../apps/web/src/routes/$locale/account/sign-in_.confirm.tsx) returns early once the token is read.
- **Lesson:** an effect that consumes something one-shot (a URL fragment, a one-time value) must be idempotent: check whether it already ran.
