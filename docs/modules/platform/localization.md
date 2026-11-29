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

The URL locale (`/uk/…`) is deferred to STF-01. `resolveLocale` takes a list of candidates, so the URL value can be put first later.

## Web flow

- The root route loader calls the server function `getI18n`. It resolves the locale, loads the catalog and returns `locale`, `locales`, `messages`, `timeZone` and `now`.
- English is imported statically; other locales load lazily (`import.meta.glob`) and are merged over English, so a missing key shows English.
- The root sets `<html lang>` and wraps the app in `I18nProvider`.
- The loader has `staleTime: Infinity`: it runs once. `setLocale` (a POST server function) sets the `locale` cookie (httpOnly, SameSite=Lax, path `/`, one year, `Secure` in production) and calls `router.invalidate()`.
- The language switcher shows native names through `Intl.DisplayNames`.

### Time zone and "now" come from the server

SSR and the browser must print identical dates, or hydration shows a mismatch. So the time zone (the network time zone from [settings](settings.md), cached 60 s per process) and `now` are decided by the server and sent to the client. `now` is the time of the first load and stays fixed during client navigation: fine for absolute dates; relative text ("5 minutes ago") will need a fresh value later.

### Caching

The HTML depends on the `Cookie` and `Accept-Language` headers. A CDN or cache in front of the storefront must `Vary` on both, or not cache HTML.

## Money

Amounts are minor units of the network currency ([settings](settings.md)), passed as `bigint` or an integer string together with the currency code. They are turned into an exact decimal string with `bigint` arithmetic and passed to `Intl.NumberFormat`, which since ES2023 formats decimal strings exactly (Chrome 106+, Firefox 116+, Safari 15.4+, Node 19+). Older engines coerce to `Number`; precision is then lost only above 2^53 minor units. Fraction digits per currency come from `Intl` (ISO 4217).

```tsx
const formatMoney = useFormatMoney();
formatMoney(125000n, currency); // the network currency from settings (useCurrency() in the admin)
```

Money never passes through `number`, not even for display ([journal](journal.md)).

## Catalogs

- Files: `apps/web/messages/<locale>.json` for the storefront and `apps/admin/messages/<locale>.json` for the admin ([Admin](../../apps/admin.md#localization)), ICU MessageFormat, nested keys per screen.
- English is the source and defines the type of keys (the `use-intl` `AppConfig` augmentation in [`messages.ts`](../../../apps/web/src/i18n/messages.ts)).
- The file name is the tag as spelled in `LOCALES`. It is case-sensitive on Linux: `pt-BR.json`.
- The web server exits at start if a configured locale has no catalog ([`validate-env.ts`](../../../apps/web/src/server-plugins/validate-env.ts)).
- [`catalog.spec.ts`](../../../apps/web/src/i18n/catalog.spec.ts) fails on unknown keys, ICU parse errors, and placeholder or argument mismatch with English. Missing keys are allowed (English fallback).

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

- Translatable catalog and location content: PLT-16 (ADR-13).
- URL locale: STF-01.
- Customer locale: IAM-03.
- The API returns error codes, not texts; frontends translate them. Documents in `docs/` stay English.

Variables: [Configuration](configuration.md#variables). The staff locale endpoint: [Sign-in and sessions](../identity/sessions.md#api).
