---
title: Platform journal
module: platform
kind: journal
audience: [developer]
---

# Platform journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### Logs and traces kept what people searched for

- **When:** 2026-12-25 · PLT-24 (#285), found by the security audit
- **Symptom:** the `request completed` lines and the `http` spans held the whole URL, with the phone number or email that staff had typed into a search.
- **Cause:** headers and bodies were kept out of the logs on purpose, the URL was not thought of. The HTTP instrumentation adds `url.query` on its own.
- **Fix:** [`pathOf`](../../../apps/api/src/observability/path-of.ts) cuts the query in the logs, a hook replaces it in the spans.
- **Lesson:** a `GET` carries personal data too. Check a new signal by looking at what it really stores, not at what we pass to it.

### Every e2e run left data in the development database

- **When:** 2026-12-25 · PLT-23 (#281), reported by the owner: the dashboard showed 24 stores named by their id
- **Symptom:** after a full e2e run the dashboard listed sales of stores that do not exist, and the bar chart of the stores grew to several screens.
- **Cause:** the e2e tests ran in the development database and each spec deleted its own rows. The sales rollup `realtime_location_sales` is written by an outbox consumer and has no foreign key, so most specs neither knew about it nor failed because of it. Some messages were also handled after the cleanup.
- **Fix:** every run gets its own database, dropped at the end, its own Redis database and no mail server ([`e2e-database.ts`](../../../apps/api/test/e2e-database.ts)). The chart draws at most eight stores.
- **Lesson:** cleaning up after tests row by row misses whatever a later feature derives from those rows. Give the tests a place that can be thrown away. And a chart whose height depends on the data needs a limit.

### Prometheus ran for weeks without its alert rules

- **When:** 2026-12-25 · PLT-23 (#281), found by the first answer of `GET /monitoring/metrics`
- **Symptom:** the local Prometheus collected metrics, but its list of alert rules was empty.
- **Cause:** the container was older than the line of `compose.yaml` that mounts `infra/prometheus/rules/`. A container keeps the mounts it was created with, and starting or restarting it does not add new ones. A `rule_files` pattern that matches no file is not an error for Prometheus.
- **Fix:** `docker compose up -d prometheus` recreates the container. The monitoring page shows a red box when no rule is loaded.
- **Lesson:** "no alerts" and "no alert rules" look the same until something tells them apart.

### `db:verify` stopped the running API

- **When:** 2026-12-24 · STF-05 (#250)
- **Symptom:** after `pnpm db:verify` the storefront answered `503`; nothing listened on :3001, while `pnpm dev` was still running.
- **Cause:** the script runs `nest build` first, with `deleteOutDir`. That removed `dist` under `nest start --watch`, whose process died and was not started again, because no source file had changed.
- **Fix:** saving any source file of the API brings it back. [Seed data](seed-data.md#invariants-pnpm-dbverify) and `CLAUDE.md` now say to stop `pnpm dev` first.
- **Lesson:** a command that only reads the database can still break the running servers through its build step.

### The seed failed beside a running API

- **When:** 2026-12-24 · PLT-18 (#144), found by following the hint of the setup page
- **Symptom:** `pnpm db:seed` stopped half-way with `The order is pickup_expired`.
- **Cause:** the API was running on the same database. In development it runs the scheduled jobs too, and `PickupExpiry` compares the hold of an order with the real clock. The seed plays two weeks of the past, so a pickup order it had just prepared looked long overdue.
- **Fix:** a process with `OUTBOX_RELAY=on` names its connections, and the seed refuses to start when it sees one ([`guards.ts`](../../../apps/api/src/seed/guards.ts)), before it empties anything. The setup page says to stop the servers first.
- **Lesson:** try an instruction in the state its reader is in. Someone who reads a hint in the admin has the servers running.

### The rehearsal failed on GitHub and passed at home

- **When:** 2026-12-24 · PLT-10 (#81), first runs of `images.yml`
- **Symptom:** first "watch.sh did not notice" that the backup storage was down; in a later run a paid order was missing after the recovery. The same script had passed on a developer's computer.
- **Cause:** two waits in the script ended too early, which only a fast computer shows.
  - It waited for `failed_count > 0` in `pg_stat_archiver`. Until the first `backup.sh` creates the place in the bucket, PostgreSQL cannot send its log, so the counter was already 10.
  - It waited for `last_archived_time` later than the payment, with the time cut to whole seconds. The file sent just before the payment passed, and the database was deleted while the order was still only on the server.
- **Fix:** [`rehearse.sh`](../../../infra/production/rehearsal/rehearse.sh) waits for a failure later than the moment the storage was stopped, and for the very file of the log that holds the order.
- **Lesson:** a test that waits for an event must tell it from an older one of the same kind: wait for the thing itself, not for a counter or a time near it.

### The pages of the images had no styles

- **When:** 2026-12-23 · PLT-10 (#81), found in the browser; every script was green
- **Symptom:** pages from the Docker images linked to a stylesheet that answered `404`. The same build on a developer's computer was fine.
- **Cause:** Tailwind reads all files that `.gitignore` does not exclude. The image build had no `.gitignore`, so the build of the server also read the finished build of the browser part, found other class names, and gave its stylesheet another name.
- **Fix:** the [`Dockerfile`](../../../Dockerfile) copies `.gitignore`. The rehearsal requests every script and stylesheet that a page links to.
- **Lesson:** `200` for a page says nothing about what a visitor sees; open a new way of running the shop in a browser once.

### A release held visitors for 20 seconds

- **When:** 2026-12-23 · PLT-10 (#81), measured in the rehearsal
- **Symptom:** requests during a release took up to 20 s, two of 160 got the maintenance page. The replacement was expected to take a few seconds.
- **Cause:** Compose first stops the API, then the storefront. The storefront finishes its open requests before it stops, and these waited 14 s for the API that was gone.
- **Fix:** the new containers, started for the check before the switch, get the names `api`, `web` and `admin` on Caddy's network and serve while the old ones are replaced ([`deploy.sh`](../../../infra/production/deploy.sh)).
- **Lesson:** measure an interruption with requests running; the time a script needs and the time a visitor waits are different things.

### Every release would have restarted PostgreSQL

- **When:** 2026-12-23 · PLT-10 (#81), found in the rehearsal
- **Symptom:** a second release of the same version stopped and started the database, although nothing in it had changed.
- **Cause:** the image of PostgreSQL is built on the server. Docker adds a build record with the time in it, so the same files give an image with a new id, and Compose replaces the container.
- **Fix:** `BUILDX_NO_DEFAULT_ATTESTATIONS=1` in [`lib.sh`](../../../infra/production/lib.sh). The rehearsal compares the start time of PostgreSQL before and after a release.
- **Lesson:** "the image did not change" means "its id did not change"; check what a repeated deploy restarts.

### Values of failed queries reached logs and stored errors

- **When:** 2026-12-23 · [#241](https://github.com/DevAgassi/flower-network/issues/241); replaces the fix of the entry below
- **Symptom:** a failed query wrote its values (emails, phones, token hashes) to the logs and, when it happened in an outbox handler, to `last_error` and `history` of the message.
- **Cause:** Drizzle puts the values into the message, the stack and `params` of `DrizzleQueryError`, and more than 20 places log or store the message of an error. The fix for traces covered one of these ways out.
- **Fix:** [`hideQueryValues`](../../../apps/api/src/database/query-errors.ts) wraps the one Drizzle method that all queries pass through and replaces the error with one that has `[redacted]` instead of the values. The span processor is removed.
- **Lesson:** when a library puts personal data into an error, clean the error where it is created; the places that use it are many and new ones appear.

### NestJS spans would have carried query values into traces

- **When:** 2026-12-23 · PLT-13 (#98); closes "No NestJS spans in traces" below
- **Symptom:** none in use, found while adding `@opentelemetry/instrumentation-nestjs-core` 0.74.0 (the first release we checked that supports Nest 12). Its spans record every exception with the message and the stack.
- **Cause:** the message of Drizzle's `DrizzleQueryError` ends with `params: <values>`, so a failed query would have sent emails, phones and token hashes to the trace storage. The `pg` spans record the driver's error, which does not have the list of values.
- **Fix:** `QueryParamsRedactor`, a span processor in front of the exporting one, replaces the values in the status, the message and the stack.
- **Lesson:** an instrumentation that records exceptions exports whatever the libraries put into error messages; read what it records before turning it on.

### k6 in Docker lost connections to an API on the host

- **When:** 2026-12-22 · PLT-09 (#80)
- **Symptom:** at five times the assumed peak a few requests of 12,000 failed with `dial: i/o timeout` after 30 s, while the API used 37% of a core and answered the others in 5 ms.
- **Cause:** most likely the network between a container and the Windows host (`host.docker.internal`, Docker Desktop) loses some new connections: the native k6 binary made 74,000 requests at up to three times that load without one failure. We did not look further into Docker.
- **Fix:** the load runner takes a native binary from `K6_BIN`; the Docker image stays the default.
- **Lesson:** before looking for a defect in the server, repeat a failed load test without the network layer between the load generator and the server.

### One e2e test deadlocked the cleanup of the others

- **When:** 2026-12-22 · #218
- **Symptom:** a full e2e run sometimes failed in `afterAll` with `deadlock detected` on `delete from orders`, in different spec files, although every test passed.
- **Cause:** the test of the `0030` backfill in `orders.e2e-spec.ts` ran `delete from state_changes` without a filter and rebuilt the history of every order before rolling back. It held locks on other files' history and waited for their orders, while their cleanup held the orders and waited for the history.
- **Fix:** the test creates temporary tables with the names of the real ones and only its own order in them; the migration's SQL runs on those.
- **Lesson:** a transaction that rolls back still holds its locks until then. For a deadlock read `docker logs flower-network-postgres-1` first: it names the statements of both sides, the client error does not.

### `Retry-After` from Redis `TTL` sent clients back too early

- **When:** 2026-12-21 · PLT-22 (#220)
- **Symptom:** found in review: the e2e test that waits `Retry-After` seconds and expects a new window could still get `429`, and with less than 0.5 s left a 15-minute group answered `Retry-After: 900`.
- **Cause:** Redis `TTL` rounds the remaining time to the nearest second (1.4 s → 1, 0.3 s → 0), and the limiter treated `0` as "no expiry" and fell back to the full window. The in-memory `FakeRedis` rounded up, so unit tests could not see it.
- **Fix:** the limiter reads `PTTL` and rounds up ([`rate-limiter.ts`](../../../apps/api/src/rate-limit/rate-limiter.ts)); the e2e test ends a window with `PEXPIRE` instead of racing a 2-second one.
- **Lesson:** when a client must not come back early, read the remaining time in milliseconds and round up; a fake of an external service must copy its rounding, or test against the real one.

### Per-address limits would have throttled every storefront visitor together

- **When:** 2026-12-21 · PLT-22 (#220)
- **Symptom:** found in design, before any limit shipped: the storefront server called the API without `X-Forwarded-For` except for account calls, so the API saw one address for all visitors.
- **Cause:** a server-rendered frontend is a proxy. Only the account calls forwarded the visitor's address; cart, catalog, checkout and sitemap calls carried the storefront server's own address. Any per-address limit would have counted all visitors as one client.
- **Fix:** `visitorApi()` ([`visitor-api.server.ts`](../../../apps/web/src/lib/visitor-api.server.ts)) on every call made for a visitor sends `X-Forwarded-For`; production `TRUST_PROXY` must list the storefront server ([Rate limits](rate-limits.md#the-storefront-must-forward-the-visitors-address)).
- **Lesson:** before limiting by client address, check that every hop forwards it; a server-rendered frontend is a proxy.

### The full e2e run ran out of database connections

- **When:** 2026-12-14 · ANL-01 (#76)
- **Symptom:** the full `test:e2e` failed with `500` in random specs (orders, payments, pos-cash-rounding, promotions-checkout), each with `sorry, too many clients already`; every failing file passed alone. A sampler of `pg_stat_activity` showed 99 client backends at the peak.
- **Cause:** every spec file boots its own app with its own pool (default `DATABASE_POOL_MAX` 10) and its own outbox relay, and Vitest runs one file per core but one (15 on a 16-core machine). The apps together could ask for 150 connections against PostgreSQL's 100; one more spec file (`analytics-views`) tipped the peak over the limit.
- **Fix:** the e2e config sets `DATABASE_POOL_MAX=5` for every spec ([`vitest.config.e2e.ts`](../../../apps/api/vitest.config.e2e.ts)); a real environment variable wins over the `.env` files.
- **Lesson:** parallel test apps multiply the pool size by the worker count; size the pool for the test run, not for one app, and when failures move between files, sample `pg_stat_activity` before suspecting the code.

### The demo seed wilted 87% of what it received

- **When:** 2026-12-05 · PLT-20 (#190)
- **Symptom:** in `demo` the warehouse received about 521,000 pieces in 90 days and about 455,000 wilted; counter sales moved about 12,000.
- **Cause:** stock targets ignored demand: 10-40 pieces of every perishable variant, 200-300 variants per store, against about 7 tickets a store a day. The first demand-based targets still wilted 56%, then 47%, 45% and 36%, each time for a different reason: (1) random bouquet assembly (1-3 kits on 80% of days, 1-4 bouquets each) made component demand lumpy, so components waited for their kit and wilted; (2) the model counted the mean bunch (4.7 stems) while a shelf level of 1-3 caps the line; (3) holding components for all 18 bouquet types per store; (4) packaging is delivered every 14 days but the warehouse held only 1.5 times the stores' levels, so ribbons ran out and blocked almost every bouquet, and the flowers waiting for them wilted.
- **Fix:** bouquets are assembled to a per-type target every day; each store keeps as many bouquet types as it sells in about two days; demand caps the line by the level (fixed point); slow perishables that would not sell within their shelf life are not carried; durable warehouse levels add 14 days of demand. Result: 10% wilts ([Stock targets](seed-data.md#stock-targets)).
- **Lesson:** a stock-out of one component stops every recipe that uses it, so measure where waste happens (per variant bucket, per location, per component) before tuning the level formula; the cheapest items (ribbons) were the bottleneck.

### `localizedColumn` typed as nullable inside `select`

- **When:** 2026-11-30 · STF-01 (#52)
- **Symptom:** `tsc` said the localized `name` from `select({ name: localizedColumn(t.name, base.name) })` is `string | null`, although the base column is NOT NULL.
- **Cause:** `localizedColumn<T extends string | null = string>` has no argument to infer `T` from. Inside `db.select({...})` TypeScript takes `T` from the contextual type and widens it to the constraint `string | null` instead of the default.
- **Fix:** pass the type explicitly, `localizedColumn<string>(...)` ([`storefront.service.ts`](../../../apps/api/src/catalog/storefront.service.ts)).
- **Lesson:** a generic parameter that only appears in the return type takes the contextual type, not its default; give it explicitly in object literals passed to generic APIs.

### Seed crashed: Nest could not resolve Outbox

- **When:** 2026-11-29 · CAT-05 (#38)
- **Symptom:** `pnpm db:seed` failed at startup with "Nest can't resolve Outbox at index [1]".
- **Cause:** the seed application has no outbox, and the stub `Outbox` provider was declared inside `SeedModule` only. `ProductMediaService` lives in `CatalogModule`, which cannot see providers of the importing module.
- **Fix:** the stub is its own `@Global()` `SeedOutboxModule` in [`seed.module.ts`](../../../apps/api/src/seed/seed.module.ts), imported by `SeedModule`, so every module sees it. Its `add` throws; the seed never deletes a photo.
- **Lesson:** a provider that a module of the graph injects must be exported by a module it can see; in the API `Outbox` is global, so a test or tool graph that replaces it must be global too.

### OpenAPI generation broke the build and the running dev server

- **When:** 2026-11-29 · CAT-05 (#38)
- **Symptom:** after `pnpm api:generate`, `tsc` emitted nothing: the `dist` folder had been wiped and the build output stayed missing.
- **Cause:** the `openapi` script ran `nest build`, which wipes `dist`, while `tsconfig.tsbuildinfo` still said the files were up to date, so the next incremental build skipped emitting.
- **Fix:** the script in [`apps/api/package.json`](../../../apps/api/package.json) compiles into `.openapi-build` (ignored by git) with `--incremental false`, runs the generator from there and never touches `dist`. It is safe while `pnpm dev` runs.
- **Lesson:** a generator must not share an output folder or incremental state with the build that other processes use.

### AWS SDK checksums broke uploads to S3-compatible storage

- **When:** 2026-11-29 · CAT-05 (#38)
- **Symptom:** uploads with the AWS SDK v3 failed against an S3-compatible server.
- **Cause:** the SDK v3 defaults add checksums to requests and validate them in responses, which S3-compatible servers do not all support.
- **Fix:** [`ObjectStorage`](../../../apps/api/src/storage/object-storage.ts) sets `requestChecksumCalculation` and `responseChecksumValidation` to `'WHEN_REQUIRED'`.
- **Lesson:** when a client library upgrade changes protocol defaults, check them against every server it must talk to, not only the vendor's.

### Currency hard-coded as UAH

- **When:** 2026-11-29 · PLT-17 (#143)
- **Symptom:** the admin formatted every amount as UAH and parsed typed costs in kopecks, and CAT-04 was planned with UAH prices. A network in another country could not use the product without code changes.
- **Cause:** currency, country and time zone were treated as constants of the code (and `TIME_ZONE` as an environment variable), although they are business facts the owner decides after installation.
- **Fix:** a single-row `settings` table with `GET /settings` and an owner-only `PATCH` ([`settings/`](../../../apps/api/src/settings/)); money is minor units of the network currency; the currency locks once any money exists, checked through a `MoneySourceRegistry` that money-holding modules register with; the apps read the settings with a 60 s cache. Details: [Network settings](settings.md).
- **Lesson:** business facts of an installation belong in the database, deployment facts in the environment. A module that stores money must register a money source, or the currency lock misses its data.

### UNION of document statuses failed on different enum types

- **When:** 2026-11-29 · PLT-08 (#30)
- **Symptom:** an invariant that unites the `status` of goods receipts, write-offs, counts and transfers with `union all` failed with `could not convert type write_off_status to goods_receipt_status`.
- **Cause:** each document table has its own PostgreSQL enum for `status`; a `union` needs one type and cannot convert between enums.
- **Fix:** cast each column to text (`status::text`) in [`invariants.ts`](../../../apps/api/src/seed/invariants.ts).
- **Lesson:** when a query unites columns of different enum types, cast them to text first.

### Seed called services without the HTTP validation

- **When:** 2026-11-29 · PLT-08 (#30)
- **Symptom:** calling services directly from the seed script could create documents the API would refuse (duplicate lines, values out of bounds).
- **Cause:** bounds and duplicate checks live in the zod schemas of the HTTP contract; the pipe runs them, the services do not.
- **Fix:** the seed parses each input with the contract schema before the service call ([`master-data.ts`](../../../apps/api/src/seed/master-data.ts), `simulation/`).
- **Lesson:** any non-HTTP caller of a service (seed, CLI, future jobs) must parse its input with the contract schema.

### Build log flooded with `MODULE_LEVEL_DIRECTIVE`

- **When:** 2026-11-29 · chore
- **Symptom:** `pnpm build` (locally and in CI) printed dozens of `[MODULE_LEVEL_DIRECTIVE] … "use client" … may not be preserved when bundling` warnings for Radix UI, TanStack Router and React Query, hiding real warnings.
- **Cause:** the warnings come only from the nitro server bundle (the third build step after `client` and `ssr`). Rolldown warns about every module-level directive other than `use strict`; React libraries mark their modules `"use client"`, which means nothing without React Server Components.
- **Fix:** `nitro({ rolldownConfig: { checks: { moduleLevelDirective: false } } })` in [`apps/admin/vite.config.ts`](../../../apps/admin/vite.config.ts) and [`apps/web/vite.config.ts`](../../../apps/web/vite.config.ts). Not an `onwarn` in `rolldownConfig`: nitro merges it over its own `onwarn`, which would drop nitro's list of ignored codes (`EVAL`, `CIRCULAR_DEPENDENCY`, `THIS_IS_UNDEFINED`, `EMPTY_BUNDLE`).
- **Lesson:** silence a bundler warning with its dedicated `checks` switch, not a catch-all `onwarn` that replaces the framework's own filter; revisit if the apps adopt React Server Components.

### CI `database` job could not find `@flower/i18n`

- **When:** 2026-11-28 · PLT-15 (#112)
- **Symptom:** in CI the `database` job failed at `pnpm db:migrate` with `TS2307: Cannot find module '@flower/i18n'`, while the `checks` job was green.
- **Cause:** workspace packages export only their built `dist/`. `db:migrate` ran `nest build` directly, not through turbo, so `^build` never ran and a clean checkout had no `packages/i18n/dist`. `checks` passed because `typecheck`, `test` and `build` go through turbo. The API had imported no workspace package before.
- **Fix:** the root `db:migrate` first runs `turbo run build --filter=@flower/api^...` (the API's workspace dependencies, not the API itself). Later steps of the job (e2e, `api:generate`) reuse that `dist/`.
- **Lesson:** a root script that builds or runs an app outside turbo must build the app's workspace dependencies first.

### Money through Intl without floats

- **When:** 2026-11-28 · PLT-15 (#112)
- **Symptom:** the obvious way to show kopecks, `Number(kopecks) / 100`, rounds above 2^53 and invites float drift in every later calculation done on the result.
- **Cause:** a JavaScript `number` is a double; money is `bigint` kopecks.
- **Fix:** `Intl.NumberFormat` (ES2023) formats decimal strings exactly, so [`formatMoney`](../../../packages/i18n/src/money.ts) turns the amount into a decimal string with `bigint` arithmetic and passes that string.
- **Lesson:** never let money pass through `number`, even for display.

### Tests could not find `tslib` after adding and removing packages

- **When:** 2026-11-18 · PLT-06 (#28)
- **Symptom:** every Nest test failed with `Cannot find package 'tslib' imported from …/@nestjs/common/…`; `pnpm install` said "Already up to date".
- **Cause:** after several `pnpm add` / `pnpm remove` runs the link `@nestjs/common → tslib@2.9.1` pointed to a store folder that no longer existed; the lockfile was correct, so a normal install saw nothing to do.
- **Fix:** `pnpm install --force` relinked every package.
- **Lesson:** "Cannot find package X" for a package that is in `pnpm-lock.yaml` means broken links, not a missing dependency — run `pnpm install --force` before changing anything.

### `nestjs-zod` does not support NestJS 12

- **When:** 2026-11-18 · PLT-06 (#28)
- **Symptom:** the usual way to use zod DTOs in Nest, `nestjs-zod` 5.6, declares `@nestjs/common ^10 || ^11` and `@nestjs/swagger` up to 11.
- **Cause:** NestJS 12 added the same capability itself: Standard Schema validation (`@Body({ schema })`, `StandardSchemaValidationPipe`) and Standard Schema → OpenAPI in `@nestjs/swagger` 12.
- **Fix:** zod schemas are used through the built-in Standard Schema support; no extra package ([API contract](api-contract.md)).
- **Lesson:** before adding an adapter library after a major framework upgrade, check whether the framework now does it natively.

### Two install-time warnings from the contract tooling

- **When:** 2026-11-18 · PLT-06 (#28)
- **Symptom:** `pnpm add @nestjs/swagger` failed with "Ignored build scripts: @scarf/scarf"; `openapi-typescript` reported an unmet peer `typescript ^5.x`.
- **Cause:** `@scarf/scarf` (pulled in by `swagger-ui-dist`) is a download-analytics install script; `openapi-typescript` 7.13 has not widened its peer range to TypeScript 6.
- **Fix:** `'@scarf/scarf': false` in `allowBuilds`; `peerDependencyRules.allowedVersions` allows TypeScript 6 for `openapi-typescript` after checking that it generates identical output with 6.0.2 ([pnpm-workspace.yaml](../../../pnpm-workspace.yaml)).
- **Lesson:** decide on every blocked install script explicitly; widen a peer range only after verifying the tool works, and note when to remove the rule.

### No NestJS spans in traces

- **When:** 2026-11-15 · PLT-05 (#27)
- **Symptom:** traces had `http`, `express` and `pg` spans, but nothing from Nest.
- **Cause:** `@opentelemetry/instrumentation-nestjs-core` 0.72.1 declares `supportedVersions: ">=4.0.0 <12"`; it silently skips `@nestjs/core` 12.
- **Fix:** the instrumentation is not installed; the express route span (`request handler - /health`) names the route.
- **Lesson:** when an instrumentation produces nothing, check its `supportedVersions` first. Follow-up: PLT-13 ([#98](https://github.com/DevAgassi/flower-network/issues/98)), blocked until [opentelemetry-js-contrib#3859](https://github.com/open-telemetry/opentelemetry-js-contrib/pull/3859) is released.

### Express was not traced without the ESM loader hook

- **When:** 2026-11-15 · PLT-05 (#27)
- **Symptom:** with the instrumentations registered but no ESM hook, traces had only `http` and `pg` spans.
- **Cause:** OpenTelemetry patches CommonJS `require()` by default; Nest 12 is ESM and imports express with `import`, which only a loader hook can intercept. A hook `include` list of package names also misses a package's internal files.
- **Fix:** [`startTracing()`](../../../apps/api/src/observability/tracing.ts) registers import-in-the-middle's synchronous hook (`module.registerHooks`) with a URL regex for the instrumented packages; it runs before the app is imported dynamically. `import-in-the-middle` is a direct dependency at the same version the instrumentations use — two copies make patching fail silently.
- **Lesson:** in an ESM app, tracing needs a loader hook registered before the app loads; verify spans in Jaeger, not only that the SDK starts.

### Grafana could not read traces from Jaeger 2.23

- **When:** 2026-11-15 · PLT-05 (#27)
- **Symptom:** the provisioned Jaeger data source in Grafana 13.2 failed its health check with `404 Not Found`.
- **Cause:** Jaeger 2.23 serves its query API under `/api/v3/…`; Grafana's Jaeger plugin still calls the old `/api/services`.
- **Fix:** no Jaeger data source in Grafana; traces are viewed in the Jaeger UI (:16686). A provisioned data source cannot be deleted through the API — it needs `deleteDatasources` in a provisioning file.
- **Lesson:** check that the two ends of an integration speak the same API version before provisioning it.

### A metric was registered twice at startup

- **When:** 2026-11-15 · PLT-05 (#27)
- **Symptom:** the API exited with `A metric with the name http_request_duration_seconds has already been registered`.
- **Cause:** the histogram was created in the constructor of `HttpMetricsMiddleware`, which was also listed as a provider; Nest creates a separate instance for `consumer.apply()`.
- **Fix:** the histogram lives in the `HttpMetrics` provider; the middleware only uses it.
- **Lesson:** create metrics in singleton providers, never in middleware, guards or other classes Nest may instantiate more than once.

### Deprecated observability packages

- **When:** 2026-11-15 · PLT-05 (#27)
- **Symptom:** the usual choices were deprecated or heavy: `prom-client` ("replaced by @prometheus-io/client"), `@opentelemetry/sdk-trace-node` ("use @opentelemetry/sdk-trace"); `@opentelemetry/sdk-node` pulled gRPC exporters and a blocked `protobufjs` install script.
- **Cause:** the Prometheus client moved to the Prometheus organisation; OpenTelemetry JS 3 merged its trace SDK packages.
- **Fix:** `@prometheus-io/client`, `@opentelemetry/sdk-trace` 3 with the OTLP/HTTP exporter and only the instrumentations we use.
- **Lesson:** check `npm view <pkg> deprecated` and the dependency tree before adopting a package from memory.

### The outbox inbox table grows forever

- **When:** 2026-11-15 · PLT-04 (#26)
- **Symptom:** found while reading the package: every processed message leaves an inbox row, and nothing ever deletes it.
- **Cause:** `@nestjs/outbox` offers `inbox.prune(age)` but does not schedule it; cleanup is left to the application.
- **Fix:** [`OutboxRetention`](../../../apps/api/src/outbox/outbox-retention.service.ts) prunes records older than 30 days daily at 03:00 with `@nestjs/schedule`; failures are logged, not thrown.
- **Lesson:** for every table a library writes to, check who deletes old rows.

### `db.transaction(tx => outbox.add(…))` does not type-check

- **When:** 2026-11-15 · PLT-04 (#26)
- **Symptom:** TypeScript error on the transaction callback when it returns `outbox.add(…)` directly.
- **Cause:** `add()` returns `Awaitable<void>` (a value or a promise), while Drizzle's callback must return a `Promise`.
- **Fix:** write the callback as `async (tx) => { await outbox.add(tx, …); }`.
- **Lesson:** always use an `async` block callback for `db.transaction()`.

### The web app checked its environment only on the first request

- **When:** 2026-11-15 · PLT-11 (#91)
- **Symptom:** the built web server started without `API_URL` and failed only when the first page was opened.
- **Cause:** `getServerEnv()` was called lazily from a server function; nothing ran at startup.
- **Fix:** a Nitro server plugin, [`validate-env.ts`](../../../apps/web/src/server-plugins/validate-env.ts), registered in `vite.config.ts`, validates at startup and exits with code 1.
- **Lesson:** fail-fast validation must run in the startup path, not in the first code that happens to need the value.

### An invalid environment produced a stack trace instead of a message

- **When:** 2026-11-15 · PLT-11 (#91)
- **Symptom:** the readable "Invalid environment configuration" list was buried in a Nest error log with a long stack trace.
- **Cause:** by default Nest logs startup errors itself (level `error`) and aborts the process.
- **Fix:** `abortOnError: false` and a startup logger without `error`; [`runOrExit()`](../../../apps/api/src/bootstrap.ts) prints the message once and exits. The full logger is enabled after startup.
- **Lesson:** startup errors are for operators: one readable message, exit code 1.

### Variables set in the shell did not reach the app under Turborepo

- **When:** 2026-11-15 · PLT-11 (#91)
- **Symptom:** `DATABASE_URL=… pnpm start` still failed with "DATABASE_URL: is required in production".
- **Cause:** Turborepo runs tasks in strict environment mode and passes only the variables it is told about.
- **Fix:** every runtime variable is listed in [turbo.json](../../../turbo.json) → `passThroughEnv` for `dev` and `start`.
- **Lesson:** a new environment variable is three edits: schema, `passThroughEnv`, docs ([Configuration](configuration.md#adding-a-variable)).

### `NODE_ENV=production node …` failed on Windows

- **When:** 2026-11-15 · PLT-11 (#91)
- **Symptom:** `pnpm start` on Windows: `'NODE_ENV' is not recognized as an internal or external command`.
- **Cause:** pnpm runs scripts in the system shell (`cmd.exe` on Windows), which has no inline variable syntax.
- **Fix:** `shellEmulator: true` in [pnpm-workspace.yaml](../../../pnpm-workspace.yaml): scripts run in pnpm's cross-platform shell. No `cross-env` dependency needed.
- **Lesson:** test scripts on Windows; prefer the shell emulator over per-script workarounds.

### `AppConfigService` could not be injected into `DatabaseModule`

- **When:** 2026-11-15 · PLT-11 (#91)
- **Symptom:** Nest could not resolve `AppConfigService` in the pool factory of `DatabaseModule`.
- **Cause:** `ConfigModule.forRoot({ isGlobal: true })` makes `ConfigService` global, but our `AppConfigService` provider lived in a non-global module.
- **Fix:** `AppConfigModule` is `@Global()` and exports `AppConfigService`.
- **Lesson:** an alias provider (`useExisting`) is only as visible as the module that declares it.

### Idle PostgreSQL connection crashed the API

- **When:** 2026-11-15 · PLT-03 (#25)
- **Symptom:** restarting the PostgreSQL container killed the running API process.
- **Cause:** when the server drops an idle connection, `pg.Pool` emits `error`; with no listener Node treats it as an unhandled `error` event and exits.
- **Fix:** [`createPool()`](../../../apps/api/src/database/database.module.ts) adds a listener that logs a warning; the pool replaces the connection itself. Covered by `database.module.spec.ts`.
- **Lesson:** every long-lived client (pg, Redis, BullMQ) needs an `error` listener.

### Port 5432 was already taken

- **When:** 2026-11-15 · PLT-01 (#23)
- **Symptom:** the PostgreSQL container could not bind port 5432.
- **Cause:** another local project's PostgreSQL already used it.
- **Fix:** host port 5433 (`POSTGRES_PORT`), pgAdmin on 5051; container ports unchanged.
- **Lesson:** use non-default host ports for local services and make them configurable.

### The MinIO image is no longer available

- **When:** 2026-11-15 · PLT-01 (#23)
- **Symptom:** `minio/minio` could not be pulled from Docker Hub.
- **Cause:** MinIO stopped publishing community images.
- **Fix:** RustFS, an S3-compatible server under Apache 2.0 ([ADR-11](../../decisions/ADR-011-rustfs-local-s3.md)); the bucket is created by an AWS CLI one-off service.
- **Lesson:** depend on the S3 API, not on a specific server; any S3-compatible storage can replace it.
