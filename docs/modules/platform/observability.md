---
title: Logs, traces and metrics
module: platform
kind: reference
audience: [developer]
---

# Logs, traces and metrics

The three signals that tell what the API and the worker are doing: **logs** (what happened), **traces** (where the time of one request went), **metrics** (how the system behaves over time).

Code: [`apps/api/src/observability/`](../../../apps/api/src/observability/) · Issue: [#27](https://github.com/DevAgassi/flower-network/issues/27)

| Signal  | Where to look locally                                                                             | Library                                      |
| ------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Logs    | The terminal of `pnpm dev` (pretty); stdout JSON in production                                    | `nestjs-pino` (pino 10)                      |
| Traces  | Jaeger UI http://localhost:16686, service `flower-api`                                            | OpenTelemetry (`@opentelemetry/sdk-trace` 3) |
| Metrics | Grafana http://localhost:3030 → Flower Network → API overview; raw: http://localhost:9465/metrics | `@prometheus-io/client`                      |

## Logs

Use Nest's `Logger` as before — it writes through pino:

```ts
private readonly logger = new Logger(OrdersService.name);

this.logger.log(`Order ${id} completed`); // level info, context "OrdersService"
```

A production line:

```json
{
  "level": "info",
  "time": "2026-11-15T21:06:53.782Z",
  "request_id": "3f2b…",
  "trace_id": "d572…",
  "span_id": "9f4f…",
  "context": "OrdersService",
  "msg": "Order 42 completed"
}
```

- **`request_id`** is on every line written during an HTTP request. It is taken from the incoming `x-request-id` header when it is safe (`[A-Za-z0-9._-]`, up to 128 characters), otherwise generated, and always returned in the `x-request-id` response header. Support can ask a user for it and find every line of that request.
- **`trace_id` / `span_id`** are added when a trace is active, so a log line leads to its trace in Jaeger.
- Each request ends with one `request completed` line: method, path, status, `responseTime` in ms. `/health` and `/metrics` are not logged.
- The query of a URL is not logged, and a trace has `REDACTED` in its place: staff search by phone number and email, and that is personal data.
- `authorization`, `cookie`, `x-api-key` and `set-cookie` are redacted; request and response headers are not logged at all.
- The error of a failed query is logged with the SQL text and without its values, see [Query errors](database.md#how-it-works).
- Level: `LOG_LEVEL` (`info` by default, `silent` under Vitest). Development output is colored single lines (`pino-pretty`).

## Traces

Tracing starts in the entry points **before** the application is imported:

```ts
// src/main.ts
startTracing('flower-api');
await import('./processes/api.js');
```

The instrumentations patch libraries as they load, so anything imported earlier would not be traced. NestJS 12 is ESM: `startTracing()` registers import-in-the-middle's synchronous loader hook (`module.registerHooks`, Node.js 24.11.1+) for the instrumented packages only.

| Instrumented   | Spans                                                                   |
| -------------- | ----------------------------------------------------------------------- |
| `http`         | One root span per incoming request (`GET /health`); outgoing HTTP calls |
| `express`      | Middlewares and the route handler (`request handler - /health`)         |
| `@nestjs/core` | The controller method with everything around it, and the handler alone  |
| `pg`           | Every query inside a request (`pg.query:SELECT flower`), pool connects  |

A request through all of them (middlewares left out):

```
GET /staff                          (http)
  request handler - /staff          (express)
    StaffController.list            (nestjs: guards, interceptors, pipes, handler)
      list                          (nestjs: the handler alone)
        pg.query:SELECT flower      (pg)
```

- The time between the start of `StaffController.list` and the start of `list` is what guards, interceptors and pipes took. A request that a guard or a pipe stopped has no `list` span.
- A NestJS span is marked as an **error for every exception**, also for an expected `401` or `404`. To find real failures filter by the `http` span's status code (`http.response.status_code`), not by `error=true`.
- Values of a failed query are not in the spans, see [Query errors](database.md#how-it-works). The SQL text is.
- The process start is one more trace, `Create Nest App` (API only).
- All `@opentelemetry/*` packages are upgraded together: two copies of `@opentelemetry/instrumentation` or `import-in-the-middle` make patching fail silently. [`tracing.e2e-spec.ts`](../../../apps/api/test/tracing.e2e-spec.ts) fails when NestJS, express or pg spans disappear, or when a route loses its access rules under the instrumentation.
- Queries outside a request (the outbox relay polls every second) are **not** traced (`requireParentSpan`), otherwise every poll would be a trace.
- `/metrics` requests are not traced.
- Spans are batched and sent over OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT`. In development it defaults to the local Jaeger; elsewhere tracing is off unless the variable is set. Buffered spans are flushed on shutdown.
- Service names: `flower-api`, `flower-worker`.

## Metrics

`GET /metrics` on a server of its own, in the Prometheus text format: for the API on `API_METRICS_PORT` (default 9465), for the worker on `METRICS_PORT` (default 9464). The API's `PORT` does not serve it, and the deployment must not publish the metrics ports. Both servers listen on all interfaces (Prometheus runs in another container), so the port must be closed to the internet by the deployment (not published, or firewalled). Prometheus scrapes both every 15 s (the API target is `host.docker.internal:9465`) ([infra/prometheus/prometheus.yml](../../../infra/prometheus/prometheus.yml)).

| Metric                                                                                              | Type      | Labels                                   | Where                                                    |
| --------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------- | -------------------------------------------------------- |
| `process_*`, `nodejs_*`                                                                             | various   | —                                        | every process                                            |
| `http_request_duration_seconds`                                                                     | histogram | `method`, `route`, `status`              | API                                                      |
| `outbox_messages_published_total`                                                                   | counter   | `topic`                                  | process running the relay                                |
| `outbox_publish_duration_seconds`                                                                   | histogram | `topic`                                  | process running the relay                                |
| `outbox_messages_retried_total`                                                                     | counter   | `topic`                                  | process running the relay                                |
| `outbox_messages_dead_lettered_total`                                                               | counter   | `topic`, `reason`                        | process running the relay                                |
| `outbox_leases_lost_total`                                                                          | counter   | —                                        | process running the relay                                |
| `rate_limit_rejections_total`                                                                       | counter   | `group`                                  | API ([Rate limits](rate-limits.md#metrics))              |
| `rate_limit_failures_total`                                                                         | counter   | —                                        | API                                                      |
| `captcha_checks_total`                                                                              | counter   | `result`                                 | API ([Captcha](../customers/README.md#captcha))          |
| `geocoding_requests_total`                                                                          | counter   | `operation`, `result`                    | API ([Address search](../fulfillment/address-search.md)) |
| `pos_feed_streams`                                                                                  | gauge     | —                                        | API (open POS feed streams)                              |
| `pos_feed_events_total`                                                                             | counter   | —                                        | API (events sent to streams)                             |
| `fiscal_documents_registrations_total`                                                              | counter   | `provider`, `register`, `kind`, `result` | API and worker (fiscal registrar)                        |
| `inventory_ledger_mismatches`                                                                       | gauge     | `check`                                  | only where `OUTBOX_RELAY=on`                             |
| `inventory_ledger_reconciliation_last_completed_timestamp_seconds`                                  | gauge     | —                                        | only where `OUTBOX_RELAY=on`                             |
| `inventory_ledger_reconciliations_total`                                                            | counter   | `result`                                 | process running the relay                                |
| `analytics_view_refreshes_total`                                                                    | counter   | `result`                                 | process running the relay                                |
| `analytics_view_refresh_duration_seconds`                                                           | histogram | `view`                                   | process running the relay                                |
| `analytics_views_last_refresh_timestamp_seconds`                                                    | gauge     | `view`                                   | only where `OUTBOX_RELAY=on`                             |
| `outbox_messages_pending`, `outbox_dead_letters`, `outbox_lag_seconds`, `outbox_messages_in_flight` | gauge     | —                                        | only where `OUTBOX_RELAY=on`                             |

- `route` is the matched pattern (`/orders/:id`), never the raw URL; unmatched requests are `unmatched`. This keeps the number of series bounded.
- Outbox counters come from the package's `OutboxEvents` stream; backlog gauges run one `relay.stats()` query per scrape. API instances with `OUTBOX_RELAY=off` do not report the gauges, so the same backlog is not counted twice.

Add a metric in any module by injecting the global `Registry`:

```ts
constructor(registry: Registry) {
  this.sales = new Counter({ name: 'pos_sales_total', help: 'POS sales', labelNames: ['location'], registers: [registry] });
}
```

Label values must come from a small fixed set (location codes, topics) — never ids, URLs or user input.

### Alert rules

Prometheus alert rules live in [infra/prometheus/rules/](../../../infra/prometheus/rules/inventory.yml) (`*.yml`), loaded through `rule_files` in `prometheus.yml` and mounted into the container by `compose.yaml`, also in production, where Prometheus and Grafana are opened [through SSH](runbook.md#logs-and-charts). Now: `InventoryLedgerMismatch`, `InventoryLedgerReconciliationStale` and `InventoryLedgerReconciliationMissing` (an `absent()` rule: the staleness rule needs the series to exist) ([Reconciliation](../inventory/ledger.md#reconciliation)), `AnalyticsViewsStale` and `AnalyticsViewsMissing` ([Analytics](../analytics/README.md#metrics-and-alerts)). Alerts show in the Prometheus UI and on the [monitoring page](#monitoring-page) only: delivery to people (Alertmanager, chat, e-mail) is not set up yet, see PLT-10 ([#81](https://github.com/DevAgassi/flower-network/issues/81)).

### Grafana dashboard

**API overview** ([infra/grafana/dashboards/api-overview.json](../../../infra/grafana/dashboards/api-overview.json)), provisioned read-only: API up, outbox pending / dead letters / lag, requests per second by route, 5xx share, latency p50/p95/p99 by route, outbox throughput, event-loop lag, memory. To change it: edit in Grafana, export the JSON, replace the file, then `docker compose restart grafana` — on Windows, Grafana does not notice changes in the mounted folder by itself.

### Monitoring page

The owner sees the state of the server at `/monitoring` of the admin ([guide](guides/monitoring.md)). Code: [`apps/api/src/monitoring/`](../../../apps/api/src/monitoring/); every route needs `monitoring:read` (owner only).

| Route                                           | Answer                                                                                                                                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /monitoring/services`                      | `up` or `down`, response time and link of PostgreSQL, Redis, the outbox, the object storage, Prometheus, Grafana, Jaeger, Mailpit and pgAdmin. A web service without an [address](configuration.md) is left out |
| `GET /monitoring/metrics?range=1h\|6h\|24h\|7d` | Six charts, scrape targets and alert rules from the HTTP API of Prometheus. `null` in a series = no data, never zero                                                                                            |
| `GET /monitoring/mail`                          | The latest ten messages of Mailpit: subject, recipients, time, link                                                                                                                                             |

- **The API asks the services, never the browser**, so they stay closed and the permission is checked in one place. They are not framed either: Grafana and pgAdmin forbid it, and in production a browser cannot reach them.
- **The sign-in of Grafana and of the storage console** is returned only outside production and only when the service runs on the same computer (`localhost`), so the keys of a real S3 configured during development never leave the API.
- **The queries are fixed** in [`prometheus.ts`](../../../apps/api/src/monitoring/prometheus.ts); the client chooses only the period.
- **A broken service is an answer, not an error:** `down` for a service, `unavailable` or `not_configured` for the metrics and the mail. A probe waits 3 seconds, a query 8.
- **The text of a mail is never returned:** it holds sign-in links.
- **In production links are `null`**: the addresses are names inside the Docker network. Only Prometheus and Grafana are configured there.

## Rules

- Log with Nest's `Logger`; never `console.log` in application code.
- Never log secrets, tokens, full request bodies or personal data.
- Metric labels have bounded values only.
- New entry points call `startTracing(<service>)` first and import the app dynamically.
