---
title: Network settings
module: platform
kind: reference
audience: [developer]
---

# Network settings

The business facts of one installation: the currency, the country, the time zone and the default language. They live in the database, not in the environment, because the owner chooses them after installation and every app must agree on them. Code: [`apps/api/src/settings/`](../../../apps/api/src/settings/). Roadmap: PLT-17 ([#143](https://github.com/DevAgassi/flower-network/issues/143)); the first-run setup is PLT-18 ([#144](https://github.com/DevAgassi/flower-network/issues/144)). Owner guides: [Set up the shop for the first time](guides/owner-first-setup.md), [Set the network settings](guides/owner-settings.md).

## Data

**`settings`** ([`settings.schema.ts`](../../../apps/api/src/settings/settings.schema.ts)) always has exactly one row (`singleton` is unique and always true). Migration `0017` inserts the defaults.

| Column                       | Meaning                                                               | Default       |
| ---------------------------- | --------------------------------------------------------------------- | ------------- |
| `currency`                   | ISO 4217 code; all amounts are minor units of it                      | `UAH`         |
| `country`                    | ISO 3166-1 alpha-2 code                                               | `UA`          |
| `time_zone`                  | IANA zone: opening hours, dates, day boundaries                       | `Europe/Kyiv` |
| `default_locale`             | one of the API `LOCALES`, or null for the app default                 | null          |
| `cash_rounding_step`         | cash rounding step in minor units, null = off                         | null          |
| `pos_discount_limit_percent` | share of a counter ticket staff may take off without a manager, 0-100 | 10            |
| `configured_at`              | set by the first successful `PATCH`; null before                      | null          |
| `updated_at`, `updated_by`   | last change and the staff member who made it                          |               |

Money everywhere is `bigint` in **minor units of this currency** (the number of digits comes from `Intl`: 2 for UAH, 0 for JPY). Prices, stock costs and totals carry no currency of their own.

## API

| Endpoint          | Permission        | Response and errors                                                                                                       |
| ----------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET /settings`   | public            | `{ currency, country, timeZone, defaultLocale, cashRoundingStep, posDiscountLimitPercent, configuredAt, currencyLocked }` |
| `PATCH /settings` | `settings:manage` | the same object; `400` invalid value or empty body; `401`; `403`; `409` `currency_locked`                                 |

`GET` is public because the storefront needs the time zone and currency before any sign-in. `settings:manage` belongs to the owner only ([roles](../identity/roles.md)).

`PATCH` takes a partial body of `currency`, `country`, `timeZone`, `defaultLocale`, `cashRoundingStep` and `posDiscountLimitPercent`; at least one field is required.

- `currency`: upper-case code known to `Intl` (ISO 4217).
- `country`: upper-case alpha-2 code known to `Intl`, except `ZZ`.
- `timeZone`: a zone `Intl` accepts (IANA).
- `defaultLocale`: one of the API `LOCALES` (stored as spelled there), or `null` to fall back to `DEFAULT_LOCALE`. An unsupported tag is `400`. Changing it moves no text: the base columns of [translatable content](localization.md#content-translations) stay in the language they were written in.
- `cashRoundingStep` (POS-07): the smallest coin at the counter in minor units (`50` = 50 kopecks), or `null` for no cash rounding (the default). It must divide one major unit and be above 1 (`isCashRoundingStep` of `@flower/i18n`: UAH allows 2, 4, 5, 10, 20, 25, 50, 100; a currency without minor units allows none), else `400`. The check also runs on a currency change, against the new currency. A cash shift copies the step when it opens, so a change applies from the next shift; see [Cash shifts](../pos/cash-shifts.md#cash-rounding-pos-07). The demo seed sets 50.
- `posDiscountLimitPercent` (POS-06): whole percent, 0 to 100. `0` means that every manual discount needs a manager, `100` that none does. It applies to the next sale at once; see [Discounts](../pos/discounts.md#limit-and-approval).

The change runs in one transaction that locks the row with `FOR UPDATE`, so two concurrent changes cannot interleave with the lock check. The first successful `PATCH` sets `configured_at`; later ones keep it.

## Currency lock

The currency cannot change once any money is recorded: old amounts would silently change meaning. `PATCH` with a different currency then answers `409` with `code: currency_locked` (the optional `code` of [`ApiError`](api-contract.md#authentication-in-the-contract)). Sending the current currency is always fine, and the other fields are never locked. `GET` reports the state as `currencyLocked`.

A module that stores amounts registers a check with `MoneySourceRegistry` ([`money-source.registry.ts`](../../../apps/api/src/settings/money-source.registry.ts)) in `onModuleInit`. The check answers "do I hold any amount?" from the module's own tables; the settings module never queries other modules' tables. The currency is locked as soon as one check says yes. A duplicate name throws.

```ts
onModuleInit() {
  this.moneySources.register('goods_receipts', async () => {
    const [row] = await this.db.select({ id: goodsReceipts.id }).from(goodsReceipts).limit(1);
    return row !== undefined;
  });
}
```

Registered now: procurement (any goods receipt), inventory (any stock batch) and catalog (any selling price, [prices](../catalog/prices.md)). **Every future module that stores money must register too** (orders, payments), or the lock would miss its data.

## In the frontends

Both apps read the settings on the server from `GET /settings` and keep them **60 seconds per process**, so one request serves many page loads.

- **Storefront** ([`network-settings.ts`](../../../apps/web/src/i18n/network-settings.ts)): `getI18n` returns the `timeZone` and `currency`. If the API fails after a first success, the last known value is served; before a first success the error surfaces. The default language is `defaultLocale` when the storefront supports it, otherwise `DEFAULT_LOCALE`.
- **Admin** ([`network-settings.ts`](../../../apps/admin/src/server/network-settings.ts)): the cache is dropped after the admin's own `PATCH`. Components read the currency through `useCurrency()`; `parseCost(text, currency)` parses typed amounts. Screen: `/settings` ([Admin](../../apps/admin.md)).

Both caches behave the same: 60 s TTL; if the API fails after a first success they serve the last known value and retry after 5 s. In the admin, dropping the cache after its own `PATCH` is protected by a generation counter, so an older in-flight read cannot restore the old value. The admin picks its default language like the storefront, with `pickDefaultLocale` from `@flower/i18n` ([`locales.ts`](../../../packages/i18n/src/locales.ts)).

A change made through another process can take up to a minute to show in one that did not make it.

## First-run setup

`configured_at` is empty until the first save. Until then the admin sends everybody with `settings:manage` from every page to `/setup`, where they confirm the settings; confirming the defaults unchanged counts. Other roles are not affected. The step before it, creating the first owner with a setup code, belongs to identity ([The first owner](../identity/sessions.md#the-first-owner)). The pages: [Admin](../../apps/admin.md#first-run-setup).

**Demo data is not part of the setup in production.** The seed creates customers with phone numbers and open pickup orders. The worker would process them and could write to strangers, and the only way to remove them is to empty the database. Outside production the page shows the command of the [seed](seed-data.md) instead of a button.

## What stays in the environment

Facts about the deployment, not the business: `API_URL`, database and Redis addresses, secrets, `LOCALES` (which catalogs are shipped) and `DEFAULT_LOCALE` (the fallback when the setting is empty). The old `TIME_ZONE` variable is gone: set the time zone in the settings. See [Configuration](configuration.md).

Rule of thumb: business facts of an installation belong in the database; deployment facts belong in the environment.

## Seed

`pnpm db:seed` writes the row (UAH, UA, Europe/Kyiv, `configured_at` set) and `--reset` keeps the table. `pnpm db:verify` checks `settings_single_row` and `settings_valid` ([Seed data](seed-data.md)).

## Limits

The currency lock check runs inside the `PATCH` transaction with `FOR UPDATE` on the settings row, but money-writing transactions do not lock that row. A goods receipt committed in the same milliseconds as a currency change could slip through. This is accepted: only the owner changes settings, normally once at setup before any money exists. Closing the gap would need a share lock on the settings row in every money-writing transaction.

## Not done yet

- Changing the currency after money exists: PLT-19 ([#147](https://github.com/DevAgassi/flower-network/issues/147)) plans it as a maintenance window. Sales and payments are blocked, the live amounts (prices, delivery costs, promotions, stock costs) are converted at the current rate, and orders, payments and goods receipts keep their original currency as an archive.
- Several currencies at once, or a currency per location: the design is one currency per network.
- Events on a settings change: frontends pick it up through the 60 s cache.
