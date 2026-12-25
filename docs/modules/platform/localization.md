---
title: Localization
module: platform
kind: reference
audience: [developer]
---

# Localization

The storefront speaks several languages. The set is configuration, not code: an adopter adds a language by adding a catalog file and a tag in the environment. Issue: [#112](https://github.com/DevAgassi/flower-network/issues/112).

Code: [`packages/i18n/`](../../../packages/i18n/) · Web [`apps/web/src/i18n/`](../../../apps/web/src/i18n/), [`apps/web/messages/`](../../../apps/web/messages/)

## Pieces

`@flower/i18n` has three entries; import only through them.

| Entry       | Content                                                                                                                                                                         | Used by       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `.`         | Zero dependencies: `parseLocaleList`, `exactLocale`, `matchLocale`, `parseAcceptLanguage`, `resolveLocale`, `pickDefaultLocale`, `mergeMessages`, `formatMoney` and its helpers | API and web   |
| `./react`   | `I18nProvider`, `useFormatMoney`                                                                                                                                                | web           |
| `./catalog` | `checkCatalog`, `missingKeys`; test time only                                                                                                                                   | catalog tests |

## Choosing the locale

First match wins:

1. the user's setting: `users.locale` for staff (customers: IAM-03);
2. the `locale` cookie;
3. the `Accept-Language` header, in q-order: `uk-UA` matches `uk`, and a supported regional tag matches its base language;
4. the network default language (`defaultLocale` in [settings](settings.md); skipped when null or not in `LOCALES` of the app), then `DEFAULT_LOCALE`.

An unsupported or invalid value falls through to the next step; it never causes an error.

Explicit choices (`PATCH /auth/me`, the web `setLocale`, `DEFAULT_LOCALE`) use `exactLocale`: case-insensitive, no base-language matching, and the value is stored as spelled in `LOCALES`.

The storefront puts the locale in the URL (`/uk/…`, STF-01): the value must equal one of `LOCALES` exactly, otherwise the page is `404`. The URL wins over every step above. Only `/` uses the steps: it redirects (302) to the preferred locale through the server function `getPreferredLocale`.

## Web flow

- The `/$locale` layout route ([`routes/$locale/route.tsx`](../../../apps/web/src/routes/$locale/route.tsx)) calls the server function `getI18n({ locale })` with the URL locale. It returns null when the locale is not exactly in `LOCALES` (the page is `404`); otherwise `locale`, `locales`, `defaultLocale`, `messages`, `timeZone`, `now` and `siteUrl`. The same loader loads the taxonomies.
- English is imported statically; other locales load lazily (`import.meta.glob`) and are merged over English, so a missing key shows English.
- The root shell reads the layout with `useMatch({ from: '/$locale' })`, sets `<html lang>` and wraps the app in `I18nProvider`.
- The loader has `staleTime: Infinity`: it runs once. `setLocale` (a POST server function) sets the `locale` cookie (httpOnly, SameSite=Lax, path `/`, one year, `Secure` in production); the cookie only feeds the redirect from `/`.
- The language switcher shows native names through `Intl.DisplayNames`. It navigates to the same path with the other locale (search kept) and sets the cookie.

### Time zone and "now" come from the server

SSR and the browser must print identical dates, or hydration shows a mismatch. So the time zone (the network time zone from [settings](settings.md), cached 60 s per process) and `now` are decided by the server and sent to the client. `now` is the time of the first load and stays fixed during client navigation: fine for absolute dates; relative text ("5 minutes ago") will need a fresh value later.

### Caching

Pages under `/{locale}/` do not depend on `Cookie` or `Accept-Language`: their HTML can be cached by URL. Only `/` varies on both headers; a cache in front of it must `Vary` on them, or not cache the redirect.

## Money

Amounts are minor units of the network currency ([settings](settings.md)), passed as `bigint` or an integer string together with the currency code. They are turned into an exact decimal string with `bigint` arithmetic and passed to `Intl.NumberFormat`, which since ES2023 formats decimal strings exactly (Chrome 106+, Firefox 116+, Safari 15.4+, Node 19+). Older engines coerce to `Number`; precision is then lost only above 2^53 minor units. Fraction digits per currency come from `Intl` (ISO 4217).

```tsx
const formatMoney = useFormatMoney();
formatMoney(125000n, currency); // the network currency from settings (useCurrency() in the admin)
```

Money never passes through `number`, not even for display ([journal](journal.md)).

Server-rendered pages must not format money (or any CLDR-dependent text) on both server and client: Node and the browser ship different locale data, e.g. `uk` UAH is `₴` in Node 26 (ICU 78) and `грн` in Chrome, and the mismatch breaks hydration. The storefront formats prices inside its server functions and renders the text ([Storefront journal](../storefront/journal.md)). The admin is a SPA and formats in the browser.

## Catalogs

- Files: `apps/web/messages/<locale>.json` for the storefront and `apps/admin/messages/<locale>.json` for the admin ([Admin](../../apps/admin.md#localization)), ICU MessageFormat, nested keys per screen.
- English is the source and defines the type of keys (the `use-intl` `AppConfig` augmentation in [`messages.ts`](../../../apps/web/src/i18n/messages.ts)).
- The file name is the tag as spelled in `LOCALES`. It is case-sensitive on Linux: `pt-BR.json`.
- The web server exits at start if a configured locale has no catalog ([`validate-env.ts`](../../../apps/web/src/server-plugins/validate-env.ts)).
- [`catalog.spec.ts`](../../../apps/web/src/i18n/catalog.spec.ts) fails on unknown keys, ICU parse errors, and placeholder or argument mismatch with English. Missing keys are allowed (English fallback).

## Content translations

Catalog and location texts can be translated (ADR-13, issue [#113](https://github.com/DevAgassi/flower-network/issues/113)). The application supports several languages; the translations themselves are added by the project that uses it. Content pages are the exception: a language has a whole version of the page, not translated fields ([ADR-19](../../decisions/ADR-019-content-page-languages.md)).

### Storage

Seven tables, each owned by its module's schema. Migration [`0022_content-translations.sql`](../../../apps/api/drizzle/0022_content-translations.sql).

| Table                        | Owner column      | Translated fields                                |
| ---------------------------- | ----------------- | ------------------------------------------------ |
| `product_translations`       | `product_id`      | `name` varchar(200), `description` text (null)   |
| `taxonomy_translations`      | `taxonomy_id`     | `name` (null)                                    |
| `taxon_translations`         | `taxon_id`        | `name` (null), `description` varchar(300) (null) |
| `option_type_translations`   | `option_type_id`  | `name` (null)                                    |
| `option_value_translations`  | `option_value_id` | `name` varchar(100), NOT NULL                    |
| `product_media_translations` | `media_id`        | `alt` varchar(300), NOT NULL                     |
| `location_translations`      | `location_id`     | `name` varchar(200), `address` varchar(500) null |

- Primary key `(owner id, locale)`; the owner foreign key is `ON DELETE CASCADE`; `locale varchar(35)` is spelled as in the API `LOCALES`; `created_at`, `updated_at`.
- CHECK constraints: a row has at least one translated field (`num_nonnulls`) and no field is blank (`btrim(x) <> ''`). Tables with a single translated field keep it NOT NULL, so a row always has it. The `translations_not_empty` invariant of [`db:verify`](seed-data.md#invariants-pnpm-dbverify) repeats the rules and catches a dropped constraint.
- Products, taxons, taxonomies and option types and values are soft-deleted, so their translations stay with the soft-deleted row. Media rows are hard-deleted and their translations cascade. Locations are never deleted.
- The base columns (`products.name`, `locations.address`, ...) are the default content. They carry no language tag. Slugs are not translated.

### Fallback

Reading in locale `L` is per field: `coalesce(t.field, base.field)` with a `LEFT JOIN` on `t.locale = L`. There is one level only (requested locale, then base). Callers resolve the tag first; a missing, invalid or unsupported tag means base content, never an error.

### Writing

The existing `PATCH` of each resource accepts an optional `translations`: `/products/{id}`, `/taxonomies/{id}`, `/taxons/{id}`, `/option-types/{id}`, `/option-values/{id}`, `/products/{id}/media/{mediaId}` and `/locations/{id}`. The permission is that of the rest of the `PATCH` (`catalog:manage`, `locations:manage`).

```json
PATCH /products/{id}
{ "translations": { "en": { "name": "Red rose" }, "pl": null } }
```

- An object replaces the row of that locale; omitted, empty or whitespace fields become null.
- `null`, or an object whose fields are all empty, deletes the row. Locales not named stay as they are.
- Strings are trimmed. At most 20 locales per patch.
- The locale must equal one of `LOCALES` (case-insensitive, no base-language matching: `en-US` is not `en`). Otherwise `400` with `code: unsupported_locale`. A locale given twice (`en` and `EN`) is `400` too. Validation runs before any write; base fields and translations are written in one transaction, so a failure changes nothing.
- A translations-only `PATCH` bumps the entity's `updatedAt`.

### Reading in the admin

Responses carry `translations: Record<locale, { fields }>` with every stored locale; a null field falls back to the base text. Present on: `Product` in single-product responses (omitted in the `GET /products` list), `ProductMedia` (always, also inside list items), `Taxonomy`, `Taxon`, `OptionType` with its `values`, `OptionValue` and `Location`. OpenAPI components: `ProductTranslation`, `NameTranslation`, `MediaTranslation`, `LocationTranslation` and the inputs `ProductTranslationInput`, `NameTranslationInput`, `MediaTranslationInput`, `LocationTranslationInput`.

### The helper

Code: [`apps/api/src/i18n/`](../../../apps/api/src/i18n/).

- `content-translations.ts`: the types `Translations<F>`, `TranslationsPatch<F>` and `TranslationTable<F>` (table, owner property, fields; each module declares its own, e.g. [`catalog.translations.ts`](../../../apps/api/src/catalog/catalog.translations.ts) and `LOCATION_TRANSLATIONS` in `locations.service.ts`); `normalizeTranslations`; `writeTranslations(tx, def, ownerId, changes)` (upsert or delete, call it inside the entity's update transaction); `readTranslations(db, def, ownerIds)`; `resolveContentLocale(tag, locales)` (uses `matchLocale`); `translationJoin(def, ownerColumn, locale)` (the join condition; a null locale matches nothing); `localizedColumn(translationCol, baseCol)` (the `coalesce`); `UnsupportedLocaleException`.
- `content-locales.ts`: the injectable `ContentLocales` (`locales`, `resolve(tag)`, `changes(patch, fields)`) and `I18nModule`, which modules with translated content import.
- `translations.contract.ts`: `translationsPatch(fields, id)`, `translationsView(fields, id)`, `localeQuery` (the zod `locale` query parameter) with `localeApiQuery` for `@ApiQuery`, and `TRANSLATIONS_NOTE`.

A localized read:

```ts
db.select({ name: localizedColumn(productTranslations.name, products.name) })
  .from(products)
  .leftJoin(
    productTranslations,
    translationJoin(PRODUCT_TRANSLATIONS, products.id, locale),
  );
```

Add a translated entity: create the `<entity>_translations` table in the module schema (composite key, cascade, the two CHECKs), declare its `TranslationTable`, import `I18nModule`, add `translations` to the `PATCH` contract (`translationsPatch`) and the response (`translationsView`), call `writeTranslations` in the update transaction and `readTranslations` when building the response, and add the table to the `translations_not_empty` invariant.

### The locale query parameter

Public endpoints take the content locale as a `locale` query parameter, not `Accept-Language`, so a response stays cacheable by its URL. The `/storefront` endpoints use it ([Storefront](../storefront/README.md#api)).

### Limitations

- Changing `defaultLocale` in [settings](settings.md) moves no text: the base columns stay as they are, in whatever language they were written.
- Not translated yet: the cart (it holds ids only), order snapshots (they keep the base name), notifications and search. Those features decide it.
- No admin screen edits translations yet.

Seed data: [Seed data](seed-data.md#what-is-generated).

## How to

Add a language (adopter):

1. Add `apps/web/messages/<tag>.json` (during development, the `translator` agent produces it from English).
2. Add the tag to `LOCALES` in the environment of both apps; optionally set `DEFAULT_LOCALE`.
3. Run `pnpm --filter @flower/web test`.

Add strings (developer):

1. Add the keys to `en.json`.
2. Use `useTranslations('<namespace>')` in the component.
3. Run the `translator` agent for the other locales.

## Not done yet

- Admin screens for content translations; translated cart, orders, notifications and search.
- Customer locale: IAM-03.
- The API returns error codes, not texts; frontends translate them. Documents in `docs/` stay English.

Variables: [Configuration](configuration.md#variables). The staff locale endpoint: [Sign-in and sessions](../identity/sessions.md#api).
