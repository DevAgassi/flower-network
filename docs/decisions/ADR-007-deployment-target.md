---
title: 'ADR-7: Deployment target'
module: architecture
kind: reference
audience: [developer]
---

# ADR-7: Deployment target

- **Status:** accepted
- **Date:** 2026-12-23
- **Feature:** PLT-10 ([#81](https://github.com/DevAgassi/flower-network/issues/81))

## Context

The system needs a place to run, HTTPS and backups. Constraints that already exist:

- the applications are stateless processes, one process per container ([Stateless processes](../architecture.md#stateless-processes));
- file storage is any S3-compatible provider ([ADR-11](ADR-011-rustfs-local-s3.md));
- the API runs with `OUTBOX_RELAY=off` next to one or more `worker` processes ([ADR-12](ADR-012-transactional-outbox.md));
- one API process carries about 600 requests a second, three times the expected peak ([load tests](../modules/platform/load-tests.md)).

| Option                                     | For                                                                           | Against                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| One Linux server (VPS), Docker Compose     | One place to understand and repair, fixed price, works at any server provider | When the server is down, the shop is down                                  |
| Kubernetes                                 | Many servers, no downtime when one of them dies                               | Needs somebody to run it; we have neither many servers nor many teams      |
| Managed platform and managed PostgreSQL    | Less to operate                                                               | Several times more expensive; the setup belongs to one provider            |
| `pg_dump` once a night                     | Simple                                                                        | Loses up to a day of sales, and money already taken has no order behind it |
| pgBackRest: copies plus the log of changes | Loses about a minute; recovery to any moment                                  | One more tool; the archive must be watched                                 |

## Decision

1. **One Linux server in the EU with Docker Compose** ([infra/production/](../../infra/production/compose.yaml)). Any provider fits.
2. **Images** are built by GitHub Actions and stored in GHCR, tagged with the commit id: `api` (also the worker and the migrations), `web`, `admin`.
3. **Caddy** is the only container with public ports. It gets the certificates itself. The API's public name answers only the messages of payment providers.
4. **pgBackRest** sends full and differential copies and every change of the database, encrypted, to an S3 bucket at **another** provider.
5. A backup counts only when it was restored: a weekly job restores it and checks the data.
6. An outside **watchdog** raises the alarm when the server stops reporting that all is well.
7. A release is one command that returns to the previous version by itself.

## Consequences

- There is no automatic failover. A dead server means a new one and a recovery from the backup: about a minute of data and up to two hours of work ([runbook](../modules/platform/runbook.md)).
- A release does not interrupt the shop: the new containers start next to the old ones. A new version of PostgreSQL does, for up to a minute.
- Growing needs no rewrite: more `api` and `worker` containers first, then PostgreSQL on a server of its own or a managed one, which changes only `DATABASE_URL`.
- Attacks from many addresses are not solved by one server. A service such as Cloudflare can be put in front ([Deployment](../modules/platform/deployment.md#a-proxy-in-front)).
- pgBackRest was announced unmaintained in April 2026 and resumed in May 2026 with sponsors. WAL-G is the alternative; only the scripts of `infra/production/` know the tool.

How it works: [Deployment](../modules/platform/deployment.md), [Backups](../modules/platform/backups.md).
