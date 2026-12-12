# CLAUDE.md

Guide for AI assistants working in this repository. Keep it short: details live in [docs/](docs/README.md).

Flower Network — omnichannel e-commerce for a city network of flower shops. Modular monolith: NestJS 12 API + worker, TanStack Start web app, pnpm 12 + Turborepo monorepo, PostgreSQL 17 via Drizzle.

## Where to look

| Need                                            | Read                                                                   |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| Architecture, domain, DB design, ADRs, AI rules | [init.md](init.md) (Ukrainian) — rules in §8, ADRs in §9               |
| Features, IDs, dependencies, issue links        | [ROADMAP.md](ROADMAP.md)                                               |
| How a module or piece works, its past problems  | [docs/modules/\<module\>/](docs/README.md) — `README.md`, `journal.md` |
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
pnpm db:seed --profile demo --reset      # fill the database with a simulated network (tiny|demo|volume; --database <name> for a separate one)
pnpm db:verify                         # check the data invariants, exit 1 on a violation
pnpm dev                               # api :3001 (with outbox relay) + web :3000 + admin :3002

pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm docs:check && pnpm rules:check
pnpm --filter @flower/api test:e2e     # real PostgreSQL, needs infra:up
pnpm build
pnpm --filter @flower/api db:generate  # migration from *.schema.ts changes
pnpm --filter @flower/api db:check
pnpm api:generate                      # after changing a controller/contract: openapi.json + client types (commit both)
pnpm --filter @flower/api user:create --email <e> --name "<n>" --role owner  # first owner, prints its password once
gh roadmap sync --dry-run              # after editing ROADMAP.md; without --dry-run it writes to GitHub
                                       # a ROADMAP description becomes the issue title: keep it short, details go in the issue body
node scripts/agents/feature-context.mjs <ID>   # ROADMAP row, dependencies, issue, module docs, lessons, init.md sections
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
  identity/               staff, sessions, roles/permissions, global AuthGuard
  customers/              storefront accounts: email-link sign-in, customer sessions (X-Customer-Token), profile
  settings/               network settings (currency, country, time zone, language), money-source registry
  i18n/                   content translations: ContentLocales, translation read/write helpers, locale query
  state-changes/          StateChanges: history of order, payment and shipment transitions (table state_changes)
  storage/                ObjectStorage over S3 (RustFS locally): put, delete, public URLs
  pos/                    counter sales: PosSales, POST /pos/sales, product search
  storefront/             public storefront read API: composition of catalog + inventory + locations
  observability/          OpenTelemetry tracing, pino logging, Prometheus metrics (GET /metrics)
  openapi/                OpenAPI builder, /docs (dev only), generator
  health/                 GET /health (database, outbox)
  <module>/               business modules (locations, catalog, …): one folder each, docs in docs/modules/<module>/
apps/api/test/            e2e tests
apps/api/drizzle/         SQL migrations (generated)
apps/api/openapi.json     API contract (generated)
apps/web/src/             storefront, TanStack Start: routes/, catalog/ (API calls, URL helpers), lib/api.server.ts (API client), seo/, env.server.ts, server-plugins/ (admin and POS: apps/admin)
apps/admin/src/           admin + future POS (ADR-14), TanStack Start SPA mode; server/ functions hold the session cookie
packages/api-client/      @flower/api-client — typed client generated from openapi.json
packages/i18n/            @flower/i18n — locales, Intl formatting, React glue, catalog check
packages/shared/          @flower/shared — non-HTTP code shared by api and web
docs/                     documentation (rules: docs/README.md)
```

## Code rules

- **Language:** code, comments, docs, commits and issues in English; conversation with the project owner in Ukrainian.
- **ESM:** relative imports in `apps/api` end in `.js`; no `__dirname`. Tests use Vitest (`vi.fn()`).
- **Config:** never read `process.env`; use `AppConfigService.get(key, { infer: true })` (api) or `getServerEnv()` (web). A new variable: schema + `turbo.json` `passThroughEnv` + [configuration doc](docs/modules/platform/configuration.md).
- **Database:** inject `@Inject(DATABASE) db: Database`. Primary keys are UUIDv7 (`$defaultFn(() => uuidv7())`). Module tables in `src/<module>/<module>.schema.ts`, re-exported from `src/database/schema.ts`. Modules never query each other's tables (importing one only to declare a foreign key is allowed). Never edit a migration on `main`.
- **Auth:** a global `AuthGuard` requires a session token on every route; open one only with `@Public()`. Guard by **permission, not role**: `@RequirePermission('area:action')` (matrix in `identity/permissions.ts`; session-only routes add `@ApiBearerAuth()`), location-owned data with `assertLocationAccess(user, locationId)`; the user comes from `@CurrentUser()`. Details: [sessions](docs/modules/identity/sessions.md), [roles](docs/modules/identity/roles.md).
- **HTTP contract:** body, params, query and responses are zod schemas in `<module>.contract.ts` (`@Body({ schema })`, `@ApiResponse({ status, standardSchema })`, `.meta({ id })`); every query parameter also gets `@ApiQuery`; growing lists use cursor pagination (`paginationQuery`, `toPage`, `pageSchema`). Frontends call the API only through `@flower/api-client`. Details: [API contract](docs/modules/platform/api-contract.md).
- **Events:** only through the outbox — `outbox.add(tx, { topic, key, payload })` inside the `db.transaction()` of the change. Handlers: `@OnOutboxMessage(topic, { consumer })` with a permanent consumer name, idempotent, writes via `ctx.processInTransaction(tx, …)`.
- **Domain:** multi-location (`location_id`) and variant-level (`variant_id`); stock changes in a transaction with a `stock_movements` record; money `bigint` minor units of the network currency (settings); time `timestamptz` UTC. Full list: init.md §8.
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
- implementation departs from [init.md](init.md) (a decision or design changed) → update `init.md` too; it stays the spec until PLT-14 ([#99](https://github.com/DevAgassi/flower-network/issues/99)) migrates it into `docs/`;
- data added by a feature → extend the seed and `db:verify` ([seed data](docs/modules/platform/seed-data.md));
- the repository is public: no secrets or personal data in docs.
