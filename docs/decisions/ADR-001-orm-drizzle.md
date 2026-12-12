---
title: 'ADR-1: ORM — Drizzle'
module: architecture
kind: reference
audience: [developer]
---

# ADR-1: ORM — Drizzle

- **Status:** accepted
- **Date:** 2026-11-15
- **Feature:** PLT-03

## Context

Drizzle and Prisma were compared against what the project needs.

| Requirement                                                                                   | Drizzle                                                                   | Prisma                                     |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------ |
| `SELECT ... FOR UPDATE` when reserving stock                                                  | Yes, in the query builder (`.for('update')`, `skipLocked`), typed         | Raw SQL only (`$queryRaw` / TypedSQL)      |
| Materialized views and `REFRESH ... CONCURRENTLY` ([analytics](../architecture.md#analytics)) | Yes, `pgMaterializedView`, `db.refreshMaterializedView(v).concurrently()` | Views are a preview; refresh needs raw SQL |
| `ltree` for categories                                                                        | Yes, `customType`                                                         | `Unsupported("ltree")`, untyped            |
| Module isolation ([modular monolith](../architecture.md#modular-monolith))                    | Yes, the schema is TypeScript code; a module exports only its own tables  | One shared client with every model         |
| Outbox in one transaction ([ADR-12](ADR-012-transactional-outbox.md))                         | Yes, `db.transaction()` with an isolation level                           | Yes, interactive transactions              |
| Migrations for review                                                                         | Yes, drizzle-kit SQL files                                                | Yes, Prisma Migrate SQL files              |
| Monorepo                                                                                      | Yes, no code generation                                                   | A separate `prisma generate` step          |

## Decision

1. Drizzle ORM and drizzle-kit with the PostgreSQL driver.
2. Version: the stable `0.45.x` branch; move to `1.0` after a stable release (on 2026-11-15 it was a release candidate).
3. Each module declares its tables in its own Drizzle schema and never queries another module's tables. A `*.schema.ts` may import another module's table only to declare a foreign key (the database guarantees integrity); when a module becomes a service, such keys are dropped.
4. NestJS gets the connection through our own `DatabaseModule` (a provider holding the `db` instance). The official `@nestjs/drizzle` (version `0.0.2` on 2026-11-15) is to be reviewed when it stabilises.

## Consequences

Fewer conveniences out of the box than Prisma (studio, DSL schema), but the critical queries (a reservation with a lock, `ltree`, materialized views) are written typed, without raw SQL. How it is used: [Database and migrations](../modules/platform/database.md).
