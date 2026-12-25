# CLAUDE.md

Guide for AI assistants working in this repository. Keep it short: details live in [docs/](docs/README.md).

Flower Network — omnichannel e-commerce for a city network of flower shops. Modular monolith: NestJS 12 API + worker, TanStack Start web app, pnpm 12 + Turborepo monorepo, PostgreSQL 17 via Drizzle.

## Where to look

| Need                                            | Read                                                                   |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| What the product is for                         | [docs/product/overview.md](docs/product/overview.md)                   |
| Architecture, stack, backend modules            | [docs/architecture.md](docs/architecture.md)                           |
| Why a decision was taken (ADRs)                 | [docs/decisions/](docs/decisions/README.md)                            |
| Features, IDs, dependencies, issue links        | [ROADMAP.md](ROADMAP.md)                                               |
| How a module works, its data, its past problems | [docs/modules/\<module\>/](docs/README.md) — `README.md`, `journal.md` |
| Design of a feature not built yet               | its GitHub issue (link in ROADMAP.md)                                  |
| Processes (API, worker, web)                    | [docs/apps/](docs/apps/)                                               |
| Issue → branch → PR → merge                     | [docs/process/workflow.md](docs/process/workflow.md)                   |
| What CI checks and how to run it locally        | [docs/process/ci.md](docs/process/ci.md)                               |
| Subagents, token budget of a session            | [docs/process/agents.md](docs/process/agents.md)                       |

Before working on a module, read its `docs/modules/<module>/` folder, including the journal.

## Commands

```bash
pnpm install
pnpm infra:up                          # Docker: PostgreSQL :5433, pgAdmin :5051, Redis, S3, Mailpit :8025 (SMTP :1025), Prometheus, Grafana :3030, Jaeger :16686
pnpm db:migrate                        # Drizzle migrations + outbox schema
pnpm db:seed --profile demo --reset      # stop `pnpm dev` first; fill the database with a simulated network (tiny|demo|volume; --database <name> for a separate one)
pnpm db:seed:content                   # adds missing demo pages, articles and news to the current database; deletes nothing, `pnpm dev` may run
pnpm db:verify                         # stop `pnpm dev` first; check the data invariants, exit 1 on a violation
pnpm --filter @flower/api load <scenario>  # k6 load test on the flower_load database (last-item|baskets|peak|limits)
pnpm dev                               # api :3001 (with outbox relay) + web :3000 + admin :3002

pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm docs:check && pnpm rules:check
pnpm --filter @flower/api test:e2e     # real PostgreSQL, needs infra:up
pnpm build
pnpm --filter @flower/api db:generate  # migration from *.schema.ts changes
pnpm --filter @flower/api db:check
pnpm api:generate                      # after changing a controller/contract: openapi.json + client types (commit both)
pnpm --filter @flower/api setup:code   # one-time code: the first owner is created on /setup of the admin
pnpm --filter @flower/api user:create --email <e> --name "<n>" --role owner  # the same from a script, prints the password once
gh roadmap sync --dry-run              # after editing ROADMAP.md; without --dry-run it writes to GitHub
                                       # a ROADMAP description becomes the issue title: keep it short, details go in the issue body
bash infra/production/rehearsal/rehearse.sh  # production stack in local Docker: install, backup, recovery, releases (9 min, ports 80 and 443)
node scripts/agents/feature-context.mjs <ID>   # ROADMAP row, dependencies, issue, module docs, lessons, ADRs, architecture sections
node scripts/agents/session-metrics.mjs --feature <ID>   # tokens and cost of a feature session (--append writes the CSV row)
```

Agent tooling ([details](docs/process/agents.md#skills-hooks-and-scripts)): skills `feature-start`, `finish-feature`, `repo-recipes` (patterns + pitfalls, read before writing code), `seed-change`; hooks block shell writes into code files and run Prettier after every Write/Edit; browser smoke uses [scripts/smoke/kit.mjs](scripts/smoke/kit.mjs).

oxlint prints nothing when there are no problems.

## Repository map

```
apps/api/src/
  main.ts, worker.ts      entry points: start tracing, then import processes/api.ts | processes/worker.ts
  config/                 zod env schema, AppConfigModule, AppConfigService
  database/               DatabaseModule (DATABASE token, Transaction type), schema.ts registry
  outbox/                 AppOutboxModule (@nestjs/outbox, schema nest_outbox), inbox retention
  redis/                  RedisModule: REDIS token (ioredis)
  identity/               staff, sessions, roles/permissions, global AuthGuard, first owner by a setup code
  customers/              storefront accounts: sign-in by a link (email, phone), customer sessions (X-Customer-Token), profile, address book, second contact and joining accounts
  settings/               network settings (currency, country, time zone, language), money-source registry
  i18n/                   content translations: ContentLocales, translation read/write helpers, locale query
  state-changes/          StateChanges: history of order, payment and shipment transitions (table state_changes)
  storage/                ObjectStorage over S3 (RustFS locally): put, delete, public URLs; processing of uploaded photos
  pos/                    counter sales: PosSales, POST /pos/sales, product search
  analytics/              materialized views of sales, returns, waste; AnalyticsRefresher; GET /analytics/dashboard
  fiscal/                 PRRO: FiscalProvider (stub, Checkbox), fiscal_documents, FiscalRegistrar (ordered per store)
  content/                pages, articles and news of blocks written by staff: drafts, revisions, schedule, a version per language (ADR-19), rubrics and tags, the holiday calendar
  storefront/             public storefront read API: composition of catalog + inventory + locations + content
  observability/          OpenTelemetry tracing, pino logging, Prometheus metrics (GET /metrics)
  openapi/                OpenAPI builder, /docs (dev only), generator
  health/                 GET /health (database, outbox)
  monitoring/             monitoring page of the owner: state of the services, charts and alerts of Prometheus, mail of Mailpit
  captcha/                Captcha over CaptchaProvider (Turnstile): check of the customer sign-in form
  geocoding/              address search of the delivery forms over Geocoder (Photon): suggestions, the address of a pin
  rate-limit/             public route limits: @RateLimit groups, Redis counters, global RateLimitGuard
  <module>/               business modules (locations, catalog, …): one folder each, docs in docs/modules/<module>/
apps/api/test/            e2e tests
apps/api/load/            k6 load tests, their runner, cart storage benchmark
apps/api/drizzle/         SQL migrations (generated)
apps/api/openapi.json     API contract (generated)
apps/web/src/             storefront, TanStack Start: routes/, sections/ (blocks any page can use), catalog/ (API calls, URL helpers), product/ (gallery and purchase of the product page), content/ (pages staff write: Markdown and blocks into sections), cart/, checkout/, account/ (parts of those pages), lib/api.server.ts (API client), seo/, env.server.ts, server-plugins/ (admin and POS: apps/admin)
apps/admin/src/           admin + future POS (ADR-14), TanStack Start SPA mode; server/ functions hold the session cookie
Dockerfile                production images: api (also worker, migrations), web, admin
infra/production/         production server: compose, Caddy, backups, deploy.sh (docs/modules/platform/deployment.md, runbook.md)
packages/api-client/      @flower/api-client — typed client generated from openapi.json
packages/i18n/            @flower/i18n — locales, Intl formatting, React glue, catalog check
packages/shared/          @flower/shared — non-HTTP code shared by api and web
docs/                     documentation (rules: docs/README.md)
```

## Code rules

- **Language:** code, comments, docs, commits and issues in English; conversation with the project owner in Ukrainian.
- **ESM:** relative imports in `apps/api` end in `.js`; no `__dirname` (use `import.meta.dirname`). Tests use Vitest (`vi.fn()`).
- **Config:** never read `process.env`; use `AppConfigService.get(key, { infer: true })` (api) or `getServerEnv()` (web); the zod schema is checked at startup, so production does not start without required values. A new variable: schema + `turbo.json` `passThroughEnv` + [configuration doc](docs/modules/platform/configuration.md).
- **Database:** inject `@Inject(DATABASE) db: Database`. Primary keys are UUIDv7 (`$defaultFn(() => uuidv7())`). Module tables in `src/<module>/<module>.schema.ts`, re-exported from `src/database/schema.ts`. Modules never query each other's tables (importing one only to declare a foreign key is allowed). Migrations are only generated by drizzle-kit (`--custom` for extensions and views), applied by `pnpm db:migrate`, never at app start; never edit a migration on `main`. Conventions (soft delete, document numbers, metadata, `state_changes`): [database](docs/modules/platform/database.md#conventions).
- **Auth:** a global `AuthGuard` requires a session token on every route; open one only with `@Public()`. Guard by **permission, not role**: `@RequirePermission('area:action')` (matrix in `identity/permissions.ts`; session-only routes add `@ApiBearerAuth()`), location-owned data with `assertLocationAccess(user, locationId)`; the user comes from `@CurrentUser()`; a new `@Public()` route needs `@RateLimit([...])` or `@NoRateLimit(reason)` (a test enforces it). Details: [sessions](docs/modules/identity/sessions.md), [roles](docs/modules/identity/roles.md).
- **HTTP contract:** body, params, query and responses are zod schemas in `<module>.contract.ts` (`@Body({ schema })`, `@ApiResponse({ status, standardSchema })`, `.meta({ id })`); every query parameter also gets `@ApiQuery`; growing lists use cursor pagination (`paginationQuery`, `toPage`, `pageSchema`). Frontends call the API only through `@flower/api-client`. Details: [API contract](docs/modules/platform/api-contract.md).
- **Events:** only through the outbox — `outbox.add(tx, { topic, key, payload })` inside the `db.transaction()` of the change. Handlers: `@OnOutboxMessage(topic, { consumer })` with a permanent consumer name, idempotent, writes via `ctx.processInTransaction(tx, …)`.
- **Domain:** multi-location (`location_id`) and variant-level (`variant_id`); money `bigint` minor units of the network currency (settings), never `float`; time `timestamptz` UTC, business days and slots in the network time zone (settings).
- **Stock:** every change of `location_stocks` runs in a transaction, locked against a concurrent sale (counter and site at once), with a `stock_movements` record (and `stock_batches` where it applies).
- **Single writers:** order, payment, shipment (and return) states change only through their state-machine service, which writes `state_changes`; order totals only through `OrderUpdater`; amounts only through `PriceCalculator`. The cart is not an order: no `cart` state in `orders`, cart storage only through `CartRepository` ([ADR-9](docs/decisions/ADR-009-cart-module.md)).
- **Integrations** (payments, fiscalization, notifications) sit behind an adapter interface so the provider can be replaced. Every webhook and every POST that creates money or a stock movement takes an idempotency key.
- **Frontend:** URL search params are the only state of catalog filters, pagination and the chosen store; the store remembered in the browser only fills in a missing `?store=`.
- **Shared code:** in `packages/*`, imported only through the package's `exports`.
- **Logs and metrics:** Nest's `Logger`, never `console.log` in app code; no tokens, passwords or personal data in logs. Metrics on the injected global `Registry`, label values from small fixed sets.
- **Long-lived clients** (pg, Redis, BullMQ) need an `error` listener, or a dropped connection crashes the process.
- **Secrets:** never read, print or edit `.env` files (only `.env.example`), SSH keys or other credentials; settings deny it and a hook blocks shell commands that mention them. Need a value → ask the owner.

## Workflow

1. Before starting a feature, rewrite its GitHub issue in detail (why, how, decision, tasks, out of scope, acceptance, glossary) — [#26](https://github.com/DevAgassi/flower-network/issues/26) is the reference.
2. Branch `feat/<feature-id>-<slug>` from `main`; commit subject `PLT-04: …`.
3. One PR per feature with `Closes #N`; the same PR sets the feature to `done` in ROADMAP.md and updates `docs/`. CI (`checks`, `database`) must be green before merge — [docs/process/ci.md](docs/process/ci.md). Never hide a command's exit code (`cmd | tail` returns tail's status).
4. Board: move the started issue (and its epic) to **In Progress**; implement, report, wait for review. Only on the owner's "commit and push": commit, push, open the PR, move the issue to **Done**. Board chores can go to the `github-ops` subagent; never bulk-edit the board.
5. Stacked PRs: merge one at a time, retarget to `main` before deleting a base branch, never in a loop.
6. Token budget ([details](docs/process/agents.md#token-budget-of-a-feature-session)): one feature per session, started with the `feature-start` skill and ended with `finish-feature`. Read with `grep -n` and line ranges, not whole files; ask `Explore` when a question spans many files. For the full diff use `git diff --stat` and the `reviewer`. Browser smoke goes to `smoke-tester`, CI fixes to `ci-investigator` + `implementer`. **Exception:** L3 code and the design of a feature are read in full, because quality comes before tokens.

## Documentation duty

In the same PR as the code ([details](docs/README.md#when-to-write-what)):

- changed behaviour → update the module's reference doc;
- new staff screen or procedure → a guide per role in `docs/modules/<module>/guides/`;
- non-obvious problem solved → entry in the module's `journal.md` (symptom, cause, fix, lesson);
- a decision changes → a new ADR in [docs/decisions/](docs/decisions/README.md); the old one becomes `superseded` and links to it. An architecture rule changes → [docs/architecture.md](docs/architecture.md);
- data added by a feature → extend the seed and `db:verify` ([seed data](docs/modules/platform/seed-data.md));
- the repository is public: no secrets or personal data in docs.
