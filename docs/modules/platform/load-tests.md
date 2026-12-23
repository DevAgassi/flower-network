---
title: Load tests
module: platform
kind: reference
audience: [developer]
---

# Load tests

[k6](https://k6.io) scenarios for the API: the stock under a crowd of buyers, the traffic of a peak hour, the rate limits; and a benchmark of cart storage. They are run by hand before a release and after a change of locks or of a frequent query. CI does not run them: times on shared runners say little, and the races of two buyers are in the e2e tests.

Code: [`apps/api/load/`](../../../apps/api/load/) · Issue: [#80](https://github.com/DevAgassi/flower-network/issues/80)

## Running

Once, create the load database (about 11 minutes, `demo` seed). The development database is never touched.

```bash
pnpm infra:up
pnpm db:seed --profile demo --database flower_load
```

Then, about a minute each, one at a time (they share ports and the processor):

```bash
pnpm --filter @flower/api load last-item
pnpm --filter @flower/api load baskets
pnpm --filter @flower/api load limits
pnpm --filter @flower/api load peak FACTOR=5
pnpm --filter @flower/api load:carts
```

Settings are `KEY=value` arguments: `FACTOR`, `DURATION` (`peak`), `RACES`, `COUNTERS`, `ONLINE` (`last-item`), `BUYERS`, `STOCK` (`baskets`).

After pulling new migrations: `pnpm db:seed --profile demo --database flower_load --reset`.

**k6** runs from a pinned Docker image. On Docker Desktop (Windows, macOS) use the native binary for `peak`: the network between a container and the host loses some new connections, and the run fails with `dial: i/o timeout` ([journal](journal.md)). Download the same version from the [k6 releases](https://github.com/grafana/k6/releases) and set `K6_BIN` to its path. With the native binary, `K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=report.html` also writes a report with charts.

## What a run does

[`run.mjs`](../../../apps/api/load/run.mjs):

1. creates a staff account for the run in `flower_load`;
2. starts the built API (port 3101, `OUTBOX_RELAY=off`) and a worker, as in production, with Redis database 5. Payment, fiscal and message providers are fakes whatever `.env` says. `NODE_ENV=test`, because production refuses `RATE_LIMITS=off`;
3. runs the k6 scenario and samples PostgreSQL connections, lock waits and the event loop lag of the API;
4. waits until the worker has published every outbox message, stops both processes;
5. runs the [data invariants](seed-invariants.md) on `flower_load`.

The exit code is 1 when a k6 threshold fails, PostgreSQL reports a deadlock, a process crashes or an invariant is violated.

## Scenarios

- **`last-item`**: 40 races; in each, 15 counters and 15 online buyers go for the only piece within 40 ms. Passes when exactly 40 pieces are sold, both sides win some races, and everyone else gets `409`.
- **`baskets`**: 40 buyers at one store, tickets of 1-4 lines over 6 variants in random order, about twice the stock. Passes without a deadlock and when pieces sold + left = received.
- **`peak`**: the load of a peak hour times `FACTOR`, at a fixed arrival rate. Passes with p95 below 300 ms for reads, 500 ms for cart writes, 1 s for orders and counter sales, no failed request and no iteration that could not start.
- **`limits`**: one address sends five times the allowed `read` and `cart-create` requests with the [rate limits](rate-limits.md) on. Passes when exactly 600 and 60 get through, every `429` has `Retry-After`, and a second address is served normally.

### The assumed peak hour

There is no real traffic yet. Factor 1 is an estimate for 9 stores: 250 visits a minute (about 8 API reads each), 25 carts filled and left, 5 online orders, 6 counter sales. Replace the constants in [`peak.js`](../../../apps/api/load/k6/peak.js) with real numbers after the first peak. The target is factor 5.

## Results of 2026-12-22

One API process; PostgreSQL and Redis in Docker Desktop, k6 on the same machine (Ryzen 7 5700X, Windows 11). Compare runs on one machine only.

**Stock.** `last-item`: 40 of 40 pieces sold once, 20 at the counter and 20 online. `baskets`: 2400 of 2400 pieces sold, 452 sales refused. No `5xx`, no deadlocks, all invariants hold.

**Peak hour**, p95:

| Factor | Requests/s | Reads   | Set a cart line | Orders and sales | API, one core | Passed |
| ------ | ---------- | ------- | --------------- | ---------------- | ------------- | ------ |
| 5      | 203        | 11 ms   | 21 ms           | 92 ms            | 35%           | yes    |
| 10     | 406        | 12 ms   | 23 ms (all)     | 110 ms           | 69%           | yes    |
| 15     | 609        | 16 ms   | 35 ms (all)     | 144 ms           | 97%           | yes    |
| 20     | 632        | 1190 ms | 2350 ms         | 849 ms           | 122%          | no     |

"(all)": these runs measured all cart requests together.

- One API process carries about 600 requests/s, three times the target. The processor of the Node.js process ends first: at factor 20 PostgreSQL had at most 7 busy connections and nobody waited for a lock. More API processes are the next step then; the API holds no state.
- Many simultaneous sales of the **same** variants at one store wait for each other: in `baskets` the slowest requests took about 3 s at roughly 40 sales a second. The whole network makes about one a second at factor 5. While they wait they hold all 10 connections of the pool, so other requests of that process wait too.

**Cart storage**, milliseconds, median, 100,000 stored carts, 10 parallel clients (1 client in brackets):

| Operation     | PostgreSQL | Redis prototype |
| ------------- | ---------- | --------------- |
| Create        | 2.2 (1.4)  | 0.8 (0.6)       |
| Read          | 2.3 (1.5)  | 0.7 (0.5)       |
| Set a line    | 8.8 (5.3)  | 0.7 (0.6)       |
| Remove a line | 4.7 (3.1)  | 0.7 (0.6)       |

What this means for the choice of storage: [ADR-9](../../decisions/ADR-009-cart-module.md#result-of-the-check-plt-09).

## Storefront pages and the size of the server

Measured on 2026-12-23 on the production containers ([Deployment](deployment.md)), one process of each, on the same machine as above, with the data of `flower_load` (187 products). A visit is five pages: home, the product list, two products, a category. Every visit has its own address, so the rate limits are on.

| Load                 | Pages/s | p95    | Storefront, one core | API, one core | PostgreSQL, one core |
| -------------------- | ------- | ------ | -------------------- | ------------- | -------------------- |
| Peak hour (factor 1) | 20      | 23 ms  | 17%                  | 20%           | 12%                  |
| Factor 5, the target | 105     | 22 ms  | 52%                  | 65%           | 54%                  |
| Factor 8.6           | 180     | 150 ms | 92%                  | 101%          | 106%                 |

No request failed. About 180 pages a second is the limit of one API process; more `api` containers are the next step.

### Size of the server

- **Start with 4 vCPU and 8 GB of memory.** The peak hour needs about half a core of this machine, and we assume that a core of a rented server is half as fast. All containers together used 1.4 GB, PostgreSQL may take 2 GB more for its cache, and a release runs the applications twice.
- **For 14 February and 8 March take 8 vCPU and 16 GB** for a week: factor 5 needs 1.7 cores here, so 3-4 rented ones, plus the counters, orders and HTTPS. Then set `POSTGRES_SHARED_BUFFERS=4GB` and `POSTGRES_CACHE_SIZE=12GB`.
- **Disk: 80 GB**, SSD. The database grows by about 1 GB a year; the rest is for images, recovery copies and up to 8 GB of the log when the backup storage is down.

### Running it

```bash
KEEP=1 infra/production/rehearsal/rehearse.sh
docker run --rm -i --network flower-rehearsal_edge -e RATE=21 grafana/k6:2.4.0 run - \
  <infra/production/rehearsal/storefront-load.js
infra/production/rehearsal/rehearse.sh down
```

`RATE` is visits a second: 4 is the assumed peak hour. The `tiny` data of the rehearsal gives faster pages than the table; for the table the rehearsal database was filled with a dump of `flower_load`.

## Not covered

- Attacks from many addresses: a service in front of the server ([Deployment](deployment.md#a-proxy-in-front)).
