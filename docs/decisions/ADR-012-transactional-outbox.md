---
title: 'ADR-12: Transactional outbox with the official @nestjs/outbox'
module: architecture
kind: reference
audience: [developer]
---

# ADR-12: Transactional outbox with the official @nestjs/outbox

- **Status:** accepted
- **Date:** 2026-11-15
- **Feature:** PLT-04

## Context

The original plan replaced by this decision was own tables `outbox_events` and `processed_events` with a relay on BullMQ. The NestJS team then released `@nestjs/outbox` with a PostgreSQL store that writes through Drizzle (`fromDrizzle(db)`).

## Decision

1. `@nestjs/outbox` (an exact version; `0.1.4` on 2026-11-15) with `PostgresOutboxStore` in the schema `nest_outbox`.
2. Messages are added only inside a transaction (`outbox.add(tx, …)`; without one the package throws `OutboxTransactionRequiredError`). Handlers are `@OnOutboxMessage(topic, { consumer })`; writes to the same database go through `ctx.processInTransaction()`.
3. Development: one process (the API runs the relay too). Production: the API with `OUTBOX_RELAY=off` and one or more `worker` processes.
4. The outbox schema is created at startup in development; in production by `pnpm db:migrate` (an application with an outdated schema does not start).
5. Inbox records older than 30 days are deleted by a daily task (`OutboxRetention`).
6. BullMQ is not an outbox: its `Queue.add()` cannot join our transaction. BullMQ stays for delayed jobs.

**Why not our own implementation.** The package already has leases with fencing tokens (several relays never deliver one message), ordering by key, retries with backoff, dead letters, an inbox, graceful shutdown and monitoring events. Our own version would repeat that with more bugs.

## Consequences

Risk: the package is version `0.x`. The exact version is pinned, and the package's contract tests (`outboxStoreContract`, `outboxInboxStoreContract` with `concurrent: true`) run against our PostgreSQL in `test:e2e`. How it works in the code: [Outbox](../modules/platform/outbox.md).
