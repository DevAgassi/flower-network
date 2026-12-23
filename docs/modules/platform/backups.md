---
title: Backups
module: platform
kind: reference
audience: [developer]
---

# Backups

What is copied, where to, and how we know that a copy works. Instructions for the day something breaks: [Runbook](runbook.md#recover-the-data). The decision: [ADR-7](../../decisions/ADR-007-deployment-target.md).

## What is kept

| Data                      | Where the copy is                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL                | An S3 bucket at another provider than the server, encrypted before it leaves ([pgBackRest](https://pgbackrest.org)) |
| Photos of products        | Their own S3 bucket with versioning on; not on the server                                                           |
| Redis                     | Nowhere: sessions, counters of rate limits. After a loss everybody signs in again                                   |
| `server.conf`, `app.conf` | The owner's password manager                                                                                        |
| Prometheus, Grafana       | Nowhere: the charts start again                                                                                     |

## How the database is copied

1. **All the time:** PostgreSQL writes every change to its log (WAL). A finished part of the log goes to S3 at once, an unfinished one after a minute at most.
2. **Every night at 01:15 UTC:** a copy of what changed since the full copy; on Sunday a full copy.
3. Four full copies are kept, with the log since the oldest of them.

So the database can become what it was at **any moment of about the last month**, and a lost server costs **about the last minute** of changes.

The copies are encrypted with `BACKUP_PASSPHRASE`. **Without it nobody can read them.** It is kept outside the server as well.

## How we know that a copy works

- **Every Sunday** [`restore-check.sh`](../../../infra/production/restore-check.sh) writes down the current position of the log, restores the newest copy with all changes into a temporary PostgreSQL, checks that it reached that position and runs [`db:verify`](seed-data.md) on it. The running shop is not touched.
- **Every 10 minutes** [`watch.sh`](../../../infra/production/watch.sh) checks that:
  - every container is healthy, the three names answer, their certificates last another week;
  - the log reaches S3, the last copy is under 26 hours old, the last restore check is under 8 days old;
  - the disk is less than 85% full.

  When all is well, it calls `WATCHDOG_URL`. **The alarm is silence:** a service outside the server (healthchecks.io, for example) writes to the owner when the calls stop. That also covers a dead server and a dead timetable.

- **Every pull request** that changes the images or `infra/` loses its database, then the whole server, and recovers both in the [rehearsal](deployment.md#rehearsal).

## When S3 does not answer

- The shop goes on. The log waits on the disk of the server, and `watch.sh` raises the alarm within minutes.
- When S3 is back, the log goes out by itself, and `watch.sh` makes a new copy.
- At 8 GB of waiting log pgBackRest drops it, so that a full disk does not stop the shop. The moments between the last sent change and the next copy can then not be recovered; the new copy ends the gap.

## Files

| File                                                                     | What it is                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `postgres/Dockerfile`                                                    | The official PostgreSQL image with pgBackRest                                 |
| `postgres/pgbackrest.conf`                                               | How many copies, compression, encryption                                      |
| `compose.yaml`, service `postgres`                                       | `archive_mode`, `archive_command`, `archive_timeout`; the bucket and its keys |
| `backup.sh`, `restore.sh`, `restore-check.sh`, `watch.sh`, `flower.cron` | The scripts and their timetable                                               |
