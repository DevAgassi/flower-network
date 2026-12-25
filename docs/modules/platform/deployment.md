---
title: Deployment
module: platform
kind: reference
audience: [developer]
---

# Deployment

How production is built and what runs there. The decision and its alternatives: [ADR-7](../../decisions/ADR-007-deployment-target.md). Step-by-step instructions (first installation, release, recovery): [Runbook](runbook.md). Copies of the database: [Backups](backups.md).

Issue: [#81](https://github.com/DevAgassi/flower-network/issues/81)

## The server

One Linux server with Docker. Everything is in [`infra/production/`](../../../infra/production/compose.yaml):

```mermaid
flowchart TB
  visitor[Visitors, staff, payment providers] -->|80, 443| caddy
  subgraph edge[network: edge]
    caddy[Caddy] --> web[web]
    caddy --> admin[admin]
    caddy -->|/payments/webhooks/* only| api
    web --> api[api]
    admin --> api
  end
  subgraph data[network: data]
    api --> pg[(postgres)]
    api --> redis[(redis)]
    worker[worker] --> pg
    worker --> redis
  end
  pg -->|copies and changes| s3[(S3 of another provider)]
```

| File                                          | What it is                                                               |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| `compose.yaml`                                | The containers                                                           |
| `caddy/Caddyfile`                             | HTTPS, the three names, the maintenance page                             |
| `postgres/`                                   | Image of PostgreSQL with pgBackRest, built on the server                 |
| `server.conf`, `app.conf`                     | Settings and secrets; only on the server, templates are `*.example.conf` |
| `deploy.sh`                                   | Releases a version                                                       |
| `backup.sh`, `restore.sh`, `restore-check.sh` | [Backups](backups.md)                                                    |
| `watch.sh`, `flower.cron`                     | Checks every 10 minutes, the timetable                                   |
| `flower`                                      | `docker compose` with the settings: `./flower ps`, `./flower logs api`   |
| `state/`                                      | The running version, times of the last copies; only on the server        |
| `rehearsal/`                                  | The whole thing on a developer's computer, see [below](#rehearsal)       |

## Images

One [`Dockerfile`](../../../Dockerfile) with a target per image. `turbo prune` leaves only the packages an app needs.

| Image   | Runs                                                                                       | Size   |
| ------- | ------------------------------------------------------------------------------------------ | ------ |
| `api`   | `dist/main.js`; the worker (`dist/worker.js`); migrations (`dist/migrate.js`); `db:verify` | 575 MB |
| `web`   | The storefront                                                                             | 335 MB |
| `admin` | The admin and POS, with the documents of `docs/` inside                                    | 344 MB |

About 330 MB of each is the shared Node.js base.

- [`images.yml`](../../../.github/workflows/images.yml) builds them after every merge to `main` and publishes them as `ghcr.io/devagassi/flower-network/<image>:<commit id>`.
- They hold no settings and no secrets: a container without its settings prints what is missing and stops.
- Processes run as the user `node`, with a read-only file system and without Linux capabilities. npm, yarn and corepack are removed: nothing installs packages in production.

## Network

- Only Caddy has public ports. PostgreSQL, Redis and `/metrics` are on internal networks; Prometheus and Grafana listen on `127.0.0.1` of the server ([opening them](runbook.md#logs-and-charts)).
- Browsers never call the API, the servers of the storefront and the admin do. So the API's public name answers `/payments/webhooks/*`, and everything else is `404`.
- **Address of the visitor.** Caddy drops the `X-Forwarded-For` a client sends and writes the real address. The API believes the header only from the `edge` network (`TRUST_PROXY`), whose addresses are fixed in `compose.yaml`. IPv6 is on in that network: otherwise Docker shows all IPv6 visitors as one address, and they share one [rate limit](rate-limits.md).
- Caddy keeps no access log, and its error log has no paths and addresses: the page of an order has its secret in the path.
- When the storefront or the admin does not answer for 20 seconds, Caddy shows [`maintenance.html`](../../../infra/production/caddy/maintenance.html) with the status `503`.

### A proxy in front

Attacks from many addresses need a service in front of the server, such as Cloudflare. Then three things change:

1. `trusted_proxies` in the global options of the `Caddyfile` lists the addresses of the service, with `trusted_proxies_strict`; otherwise every visitor looks like the service.
2. The firewall of the server accepts 80 and 443 only from those addresses.
3. `TRUST_PROXY` stays as it is: the API still talks only to our own containers.

## Database access

The application's role `flower` owns its database and is not a superuser. The superuser has no password and is reachable only inside the container. `DATABASE_PASSWORD` in `server.conf` is the truth: every release and recovery sets it again.

## Release

`./deploy.sh [commit]`, by default the newest `main`:

1. Takes the images and the `infra/` folder of the commit.
2. Runs the migrations, while the old version serves visitors.
3. Starts the new API, storefront and admin next to the old ones, without visitors. If one does not become healthy, the release stops here and nobody notices.
4. Lets these new containers serve the visitors, replaces the old ones behind them, then removes the extra copies. In the rehearsal every request during a release was answered, the slowest in 0.23 s.
5. Asks the shop and the admin through Caddy. If they or the worker do not work, starts the previous version again. The extra copies serve until then.
6. Deletes the images of all versions except the running and the previous one.

**Migrations.** The old version runs on the new schema in steps 2–4 and after a return. So a migration that removes or renames something goes into a **later** release than the code that stops using it. Migrations are never undone by the script; the way back for data is [recovery to a moment](runbook.md#recover-the-data).

For about 20 seconds the server runs the API, the storefront and the admin twice, which takes about 1 GB of memory.

Changed settings are applied the same way: release the running commit again. Only changes of PostgreSQL itself (its password, version, settings) restart it, and the shop is down for up to a minute.

## Rehearsal

```bash
infra/production/rehearsal/rehearse.sh          # everything, then cleans up
KEEP=1 infra/production/rehearsal/rehearse.sh   # leaves the stack running: https://shop.localhost, https://admin.localhost
infra/production/rehearsal/rehearse.sh down
```

[The script](../../../infra/production/rehearsal/rehearse.sh) starts this production stack on a computer with Docker, with stand-ins for what is rented: S3 (RustFS), mail (Mailpit), the watchdog, the image store. Certificates come from Caddy's own authority, which works for `*.localhost` names. It installs the first version, pays an order through the public address, makes a copy, cuts off the backup storage, deletes the database and recovers it, deletes the whole server and recovers it from the settings and the backup, changes the database password, releases a new version while visitors open pages, and then two broken versions. It takes about 9 minutes. It stops at the first thing that is not as expected.

It uses its own project, volumes and temporary folder; the development database is not touched. Run it before a pull request that changes `infra/` or the `Dockerfile`, and before the first launch. It also runs on GitHub, [by hand](../../process/ci.md#images-of-production).
