---
title: Runbook
module: platform
kind: guide
audience: [developer]
---

# Runbook

What to type on the production server. How it is built: [Deployment](deployment.md), [Backups](backups.md).

All commands run as the user `flower` in `/opt/flower/infra/production`. `./flower` is `docker compose` with the settings of this server.

| What happened                           | Go to                                       |
| --------------------------------------- | ------------------------------------------- |
| The watchdog wrote                      | [An alarm](#an-alarm)                       |
| A new version is ready                  | [Release](#release)                         |
| The new version is bad                  | [Go back](#go-back-to-the-previous-version) |
| Data was deleted, or the server is gone | [Recover the data](#recover-the-data)       |
| A password or a key leaked              | [Change a secret](#change-a-secret)         |

## First installation

**Before you start:**

- A server in the EU with Ubuntu 24.04 or newer, its own IPv4 and IPv6 address, the size from [Load tests](load-tests.md#size-of-the-server).
- DNS: `A` and `AAAA` records of three names (the shop, the admin, the API) that point to it. **No IPv6 on the server → no `AAAA` record**, or some visitors and the certificate authority do not reach the shop.
- Two S3 buckets with a key each: one for photos, one for backups **at another provider than the server**. The key for backups may touch only its own bucket.
- An SMTP account, Turnstile keys, keys of the payment provider.
- A check at a watchdog service (healthchecks.io, for example): period 10 minutes, grace 20 minutes.

**On GitHub, once:** after the first merge that built images, make the packages `api`, `web` and `admin` public (Packages → the package → Package settings → Change visibility). They hold no secrets, and the server then needs no GitHub token.

**On the server, as root:**

1. Install Docker Engine 28 or newer from [Docker's own repository](https://docs.docker.com/engine/install/ubuntu/).
2. Leave open in the firewall of the provider: 22 (better: only from your address), 80, 443 TCP, 443 UDP.
3. Allow SSH only with keys, and turn on `unattended-upgrades`.
4. Create the user and the folder. A member of `docker` has the power of root: keep this user's key as safe as root's.

   ```bash
   useradd --create-home --shell /bin/bash --groups docker flower
   install -d -o flower -g flower /opt/flower
   ```

**As `flower`:**

1. Get the repository and make the settings:

   ```bash
   umask 022
   git clone https://github.com/DevAgassi/flower-network.git /opt/flower
   cd /opt/flower/infra/production
   install -m 600 server.example.conf server.conf
   install -m 600 app.example.conf app.conf
   ```

2. Fill in both files. Save a copy in the password manager, above all `BACKUP_PASSPHRASE`: **without it the backups cannot be read.**
3. Release, then make the setup code. It works once, for 24 hours; the same command makes a new one:

   ```bash
   ./deploy.sh
   ./flower exec api node dist/identity/create-setup-code.js
   ```

   Give the owner the address of the admin and the code. They create their account with their own password and confirm the network settings ([guide](guides/owner-first-setup.md)). **Whoever has the code can become the owner**, so send it privately.

4. Make the first copy and prove that it can be restored:

   ```bash
   ./backup.sh full && ./restore-check.sh
   ```

5. As root, turn on the timetable: `install -m 644 /opt/flower/infra/production/flower.cron /etc/cron.d/flower`.
6. Run `./watch.sh`. No output means that all is well and the watchdog was called.
7. When the owner has finished the setup, fill in the stores and the catalog in the admin. Pay one real order of the smallest amount and refund it.

## Release

```bash
./deploy.sh              # the newest main
./deploy.sh <commit>     # a certain version
```

The images must be ready: the workflow `images` of that commit is green on GitHub. The last line says `Released …`, or what is still running and why. When `flower.cron` has changed, copy it again (step 5 above).

### Go back to the previous version

```bash
./deploy.sh "$(cat state/previous)"
```

The database keeps its new shape; [our rules for migrations](deployment.md#release) make the previous version work with it.

## An alarm

```bash
journalctl -t flower-watch --since '1 hour ago'
```

| The line says                                     | Do                                                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `… is unhealthy`, `restarting`, `missing`         | `./flower logs --tail 100 <service>`, then `./flower up --detach <service>`                                                  |
| `https://… does not answer`                       | `./flower ps`; the DNS records; the firewall; `./flower logs caddy`                                                          |
| `the certificate of … ends`                       | `./flower logs caddy`: usually DNS points elsewhere, or port 80 is closed                                                    |
| `changes of the database do not reach the backup` | `./flower logs --tail 50 postgres`: the bucket, its key, the bill of the provider. It continues by itself                    |
| `no backup for a day`                             | `journalctl -t flower-backup`, then `./backup.sh`                                                                            |
| `no successful restore check for a week`          | `./restore-check.sh` and read its error. **Treat it as if there were no backup**                                             |
| `the disk is …% full`                             | `docker system df`; `./flower exec postgres du -sh /var/lib/postgresql/data/*`: old `pgdata-before-*` folders can be deleted |
| nothing at all                                    | The server or cron is dead: the panel of the server provider                                                                 |

### Logs and charts

```bash
./flower logs --follow --since 10m api worker
ssh -L 3030:127.0.0.1:3030 flower@<server>     # on your computer, then http://localhost:3030 (user admin)
```

The password of Grafana is `GRAFANA_ADMIN_PASSWORD` of the first start; later it is changed in Grafana. Prometheus opens the same way on port 9090. The owner sees the main charts, the alerts and the state of the services without SSH, on the [monitoring page](guides/monitoring.md) of the admin.

## Recover the data

### The server is gone

1. Do steps of [First installation](#first-installation) on a new server up to filling in the settings. **Take both files from the password manager**: with a new `BACKUP_PASSPHRASE` the old copies cannot be read.
2. Point the DNS records to the new server.
3. Bring back the database, then start the shop:

   ```bash
   ./restore.sh
   ./deploy.sh
   ```

4. Turn on the timetable, run `./restore-check.sh` and `./watch.sh`.

Check that the old server is really off: two servers must not write to one backup.

**How long it takes.** On 2026-12-24 this was tried in local Docker with a small database (46 MB): all containers, volumes and `state/` deleted, only the two settings files and the backup left. `restore.sh` and `deploy.sh` together needed 51 seconds to a working shop, and no paid order was missing. The images were already on the machine. A real recovery takes longer: the database is downloaded, and ordering a server, installing Docker and changing DNS is most of the work. Plan up to two hours.

### Data was deleted by mistake

`restore.sh --time` returns the **whole** database to a moment. Everything after it is lost: orders, payments, sales in the shops. For a few rows it is better to correct them in the admin.

```bash
./restore.sh --time '2027-02-14 09:30:00+00'     # +00 is UTC
```

- The time must be later than the end of a copy that is still kept (the last month).
- It asks for a confirmation, stops the shop, and starts it again when the database is ready.
- The files from before are kept in the volume as `pgdata-before-<time>`. Delete them when all is well: they take as much space as the database.
- To undo it, run `./restore.sh --time` with the moment just before the first recovery.

### After a recovery

Payments of the lost minutes exist at the payment provider, but not with us:

1. Open the provider's list of payments for the time between the recovered moment and now.
2. A payment whose order we do not have: refund it in the provider's panel, or call the customer and enter the order again.
3. The shops compare the last sales with the receipts of the cash register.

## Change a secret

Edit the file, then release the running version again: `./deploy.sh "$(cat state/version)"`. Update the copy in the password manager.

| Secret                                | Note                                                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_PASSWORD`                   | The release sets it in the database and restarts PostgreSQL: the shop is down for up to a minute                      |
| `BACKUP_S3_*`                         | Create the new key first, delete the old one after the release. PostgreSQL restarts, which takes some seconds         |
| `BACKUP_PASSPHRASE`                   | Works only for a new place: also change `BACKUP_S3_BUCKET`, then `./backup.sh full`. Keep the old bucket for a month  |
| Keys of payments, mail, Turnstile, S3 | Create the new key at the provider first. Release when nobody is paying: messages signed with the old key are refused |
| `GRAFANA_ADMIN_PASSWORD`              | Changed in Grafana                                                                                                    |

## Updates of the server

- **System packages** come by themselves. When a restart is needed (`/var/run/reboot-required`), run `reboot` at night; the containers start by themselves.
- **PostgreSQL 17.x, Caddy, Redis:** their versions are in `compose.yaml` and `postgres/Dockerfile`, and change with a release. To get the newest fixes of the same version: `./flower pull caddy redis prometheus grafana`, `./flower build --pull postgres`, then `./deploy.sh "$(cat state/version)"`.
- **A new major version of PostgreSQL** is a task of its own: the files of the old version cannot be opened by the new one.
