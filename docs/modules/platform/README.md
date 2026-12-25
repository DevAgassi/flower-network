---
title: Platform
module: platform
kind: overview
audience: [developer]
---

# Platform

The technical foundation every business module stands on: repository and build, configuration, database access, events between modules and local infrastructure. It holds no business logic.

Roadmap: PLT-01…PLT-25 in [ROADMAP.md](../../../ROADMAP.md) · Architecture: [architecture.md](../../architecture.md)

## Pieces

| Piece                 | Code                                                                                                                                | Reference                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Monorepo and build    | [`package.json`](../../../package.json), [`turbo.json`](../../../turbo.json), [`pnpm-workspace.yaml`](../../../pnpm-workspace.yaml) | [Monorepo](monorepo.md)                                                   |
| Configuration         | [`apps/api/src/config/`](../../../apps/api/src/config/), [`apps/web/src/env.server.ts`](../../../apps/web/src/env.server.ts)        | [Configuration](configuration.md)                                         |
| Database              | [`apps/api/src/database/`](../../../apps/api/src/database/), [`apps/api/drizzle/`](../../../apps/api/drizzle/)                      | [Database](database.md)                                                   |
| Outbox                | [`apps/api/src/outbox/`](../../../apps/api/src/outbox/)                                                                             | [Outbox](outbox.md)                                                       |
| API contract          | [`apps/api/src/openapi/`](../../../apps/api/src/openapi/), [`packages/api-client/`](../../../packages/api-client/)                  | [API contract](api-contract.md)                                           |
| Logs, traces, metrics | [`apps/api/src/observability/`](../../../apps/api/src/observability/)                                                               | [Observability](observability.md)                                         |
| Monitoring page       | [`apps/api/src/monitoring/`](../../../apps/api/src/monitoring/)                                                                     | [Observability](observability.md#monitoring-page)                         |
| Local infrastructure  | [`compose.yaml`](../../../compose.yaml), [`infra/`](../../../infra/)                                                                | [Local infrastructure](local-infrastructure.md)                           |
| Seed data, invariants | [`apps/api/src/seed/`](../../../apps/api/src/seed/)                                                                                 | [Seed data](seed-data.md), [Seed invariants](seed-invariants.md)          |
| Localization          | [`packages/i18n/`](../../../packages/i18n/), [`apps/web/src/i18n/`](../../../apps/web/src/i18n/)                                    | [Localization](localization.md)                                           |
| Network settings      | [`apps/api/src/settings/`](../../../apps/api/src/settings/)                                                                         | [Network settings](settings.md)                                           |
| Rate limits           | [`apps/api/src/rate-limit/`](../../../apps/api/src/rate-limit/)                                                                     | [Rate limits](rate-limits.md)                                             |
| Load tests            | [`apps/api/load/`](../../../apps/api/load/)                                                                                         | [Load tests](load-tests.md)                                               |
| Production            | [`Dockerfile`](../../../Dockerfile), [`infra/production/`](../../../infra/production/compose.yaml)                                  | [Deployment](deployment.md), [Backups](backups.md), [Runbook](runbook.md) |
| Security              | [`SECURITY.md`](../../../SECURITY.md), [`.github/workflows/`](../../../.github/workflows/)                                          | [Security](security.md)                                                   |
| Health check          | [`apps/api/src/health/`](../../../apps/api/src/health/)                                                                             | [API and worker](../../apps/api.md#health-check)                          |

## How it fits together

```mermaid
flowchart LR
  env[Environment variables] -->|validated at startup| config[AppConfigModule]
  config --> db[DatabaseModule<br/>pg pool + Drizzle]
  db --> outbox[AppOutboxModule<br/>store in schema nest_outbox]
  db --> modules[Business modules]
  modules -->|"outbox.add(tx, …)"| outbox
  outbox -->|relay delivers after commit| handlers["@OnOutboxMessage handlers"]
  obs[ObservabilityModule<br/>pino logs, /metrics] -.-> modules
  health[GET /health] --> db
  health --> outbox
```

1. `AppConfigModule` validates the environment with zod; the process does not start with an invalid one.
2. `DatabaseModule` opens one pool and exposes the Drizzle instance as `DATABASE`.
3. Business modules change data in a transaction and add events to the outbox in the same transaction.
4. The relay (in the API in development, in the worker in production) delivers events to handlers after commit.
5. Tracing starts in the entry point before the app is imported; `ObservabilityModule` provides pino logging and `/metrics`.

## Journal

Problems and their solutions: [journal.md](journal.md).
