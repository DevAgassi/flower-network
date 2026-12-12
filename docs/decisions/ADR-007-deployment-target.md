---
title: 'ADR-7: Deployment target'
module: architecture
kind: reference
audience: [developer]
---

# ADR-7: Deployment target

- **Status:** proposed
- **Date:** — (not decided)
- **Feature:** PLT-10 ([#81](https://github.com/DevAgassi/flower-network/issues/81))

## Context

Where and how the system runs in production is not decided. The original plan needed it by Stage 4; it is decided in PLT-10 ([#81](https://github.com/DevAgassi/flower-network/issues/81)). Constraints that already exist:

- the applications are stateless processes, one process per container ([Stateless processes](../architecture.md#stateless-processes));
- file storage is any S3-compatible provider ([ADR-11](ADR-011-rustfs-local-s3.md));
- the API runs with `OUTBOX_RELAY=off` next to one or more `worker` processes ([ADR-12](ADR-012-transactional-outbox.md));
- images are built with `turbo prune <app> --docker` ([ADR-10](ADR-010-monorepo.md)).

## Decision

Open question: the hosting environment (own server, container platform, or a managed cloud) and the orchestrator. No default.

PostgreSQL backups (`pg_dump` and WAL archiving) belong to this decision: they are configured when the target is chosen.

## Consequences

Until it is accepted, only local infrastructure exists ([Local infrastructure](../modules/platform/local-infrastructure.md)). When decided, this file becomes `accepted` and records the choice.
