---
title: Configuration and modes
module: platform
kind: reference
audience: [developer]
---

# Configuration and modes

Every environment variable an app reads is declared in a zod schema and validated **at startup**. In production a missing required value stops the process before it serves anything (twelve-factor config, fail fast).

Code: API [`apps/api/src/config/`](../../../apps/api/src/config/) · Web [`apps/web/src/env.server.ts`](../../../apps/web/src/env.server.ts), [`apps/web/src/server-plugins/validate-env.ts`](../../../apps/web/src/server-plugins/validate-env.ts)

## How to use it

API — inject the typed service:

```ts
constructor(private readonly config: AppConfigService) {}

const url = this.config.get('DATABASE_URL', { infer: true }); // string, already validated
```

Scripts outside Nest (drizzle-kit, migrations) call `loadEnv()` from `env-files.ts`: the same files and the same schema.

Web server code — `getServerEnv().API_URL`. Never import `env.server.ts` from client code.

## Modes

The mode is `NODE_ENV`: `development` (default), `test` (set by Vitest) or `production`.

|                      | Development (`pnpm dev`)                                                 | Production (`pnpm start`)                                   |
| -------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Configuration source | Real environment variables, then `apps/<app>/.env`, then the root `.env` | Real environment variables only; `.env` files are ignored   |
| Missing variables    | Local defaults that match `compose.yaml`                                 | Required variables must be set, otherwise the app exits     |
| Code                 | Watch mode (Nest, Vite)                                                  | Built output (`pnpm start` builds first)                    |
| Outbox schema        | Created at startup                                                       | Applied by `pnpm db:migrate`; startup fails if it is behind |
| Logs                 | Colored single lines                                                     | One JSON object per line on stdout                          |
| Tracing              | On, sent to the local Jaeger                                             | Off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set             |

An invalid environment prints every problem at once and exits with code 1:

```
Invalid environment configuration:
  - PORT: Too big: expected number to be <=65535
  - DATABASE_URL: is required in production
```

Run the production build locally:

```bash
# bash
DATABASE_URL=postgres://flower:flower@localhost:5433/flower API_URL=http://localhost:3001 pnpm start
```

```powershell
# PowerShell
$env:DATABASE_URL="postgres://flower:flower@localhost:5433/flower"; $env:API_URL="http://localhost:3001"; pnpm start
```

## Variables

| Variable                      | App                | Default (outside production)                                          | Production                                                                                 | Purpose                                                                                                                                                                                                                                                             |
| ----------------------------- | ------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | api, web           | `development`                                                         | `production` (set by `start`)                                                              | Mode, see above                                                                                                                                                                                                                                                     |
| `PORT`                        | api                | `3001`                                                                | optional                                                                                   | HTTP port of the API                                                                                                                                                                                                                                                |
| `DATABASE_URL`                | api                | `postgres://flower:flower@localhost:5433/flower`                      | **required**                                                                               | PostgreSQL connection string (also used by drizzle-kit)                                                                                                                                                                                                             |
| `DATABASE_POOL_MAX`           | api                | `10`                                                                  | optional (1–100)                                                                           | Maximum connections in the pool                                                                                                                                                                                                                                     |
| `REDIS_URL`                   | api                | `redis://localhost:6379`                                              | **required**                                                                               | Redis connection string (sessions, login limits)                                                                                                                                                                                                                    |
| `OUTBOX_RELAY`                | api                | `on`                                                                  | `off` on API-only instances                                                                | `on`: this process publishes outbox messages; `off`: only adds them (a worker publishes)                                                                                                                                                                            |
| `PAYMENT_PROVIDERS`           | api                | `fake` outside production, empty in production                        | comma list of `fake`, `liqpay`; empty or `none` = off; `fake` is refused in production     | Payment providers (ADR-4), the first is the default: `fake` accepts every payment at once (development and tests); `liqpay` is LiqPay Checkout. Empty turns online payment off (`GET /payments/methods` omits `online`, `POST /orders` with `online` answers `409`) |
| `FISCAL_PROVIDER`             | api                | `stub` outside production, `none` in production                       | `none` or `stub`; `stub` is refused in production                                          | Software cash register provider of the counter (FSC-01, [Fiscal](../fiscal/README.md#providers)): `stub` registers every fiscal document at once with a `STUB-` number (development and tests); `none` records no fiscal documents                                  |
| `NOTIFICATION_CHANNELS`       | api                | `email`                                                               | `email` or `none`; empty or `none` = off                                                   | Notification channels (ADR-5), comma list, the first is the default. Empty or `none` turns notifications off: nothing is recorded or sent ([Notifications](../notifications/README.md))                                                                             |
| `SMTP_URL`                    | api                | `smtp://localhost:1025` (Mailpit)                                     | required in production while `email` is listed; `smtp://` or `smtps://`                    | SMTP server of the email channel                                                                                                                                                                                                                                    |
| `MAIL_FROM`                   | api                | `Flower Network <no-reply@localhost>`                                 | required in production while `email` is listed                                             | `From` header of the email channel                                                                                                                                                                                                                                  |
| `LIQPAY_PUBLIC_KEY`           | api                | not set                                                               | **required** with `liqpay`                                                                 | LiqPay public key                                                                                                                                                                                                                                                   |
| `LIQPAY_PRIVATE_KEY`          | api                | not set                                                               | **required** with `liqpay`                                                                 | LiqPay private key (signs checkouts, verifies webhooks); a secret, never logged                                                                                                                                                                                     |
| `LIQPAY_SANDBOX`              | api                | `false`                                                               | `true` or `false`                                                                          | `true` adds `sandbox: 1` to checkouts and counts the `sandbox` status as paid                                                                                                                                                                                       |
| `API_PUBLIC_URL`              | api                | `http://localhost:3001` outside production                            | **required** in production with `liqpay` or while `NOTIFICATION_CHANNELS` includes `email` | Public base URL of the API; LiqPay posts webhooks to `<API_PUBLIC_URL>/payments/webhooks/liqpay`. Trailing slashes are stripped                                                                                                                                     |
| `STOREFRONT_URL`              | api                | `http://localhost:3000` outside production                            | **required** in production with `liqpay`                                                   | Public base URL of the storefront; the customer returns to `<STOREFRONT_URL>/<locale>/orders/<token>?payment=return`; order emails link to `<STOREFRONT_URL>/<locale>/orders/<token>`. Trailing slashes are stripped                                                |
| `LOG_LEVEL`                   | api                | `info` (`silent` under Vitest)                                        | optional                                                                                   | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                                                                                                                                                                                                      |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | api                | `http://localhost:4318` (Jaeger) in development; not set under Vitest | optional; not set = tracing off                                                            | OTLP/HTTP endpoint for traces, without `/v1/traces`                                                                                                                                                                                                                 |
| `METRICS_PORT`                | api (worker)       | `9464`                                                                | optional                                                                                   | Port of the worker's `/metrics`; the API serves `/metrics` on `PORT`                                                                                                                                                                                                |
| `TRUST_PROXY`                 | api                | `loopback`                                                            | off                                                                                        | Proxies whose `X-Forwarded-For` the API believes for `request.ip`; see below                                                                                                                                                                                        |
| `S3_ENDPOINT`                 | api                | `http://localhost:9000` (RustFS)                                      | optional (empty = AWS S3)                                                                  | S3-compatible endpoint of the media storage; setting it also turns path-style addressing on                                                                                                                                                                         |
| `S3_REGION`                   | api                | `us-east-1`                                                           | optional                                                                                   | Signing region; any value works for RustFS                                                                                                                                                                                                                          |
| `S3_BUCKET`                   | api                | `flower-media`                                                        | **required**                                                                               | Bucket for media (3-63 characters)                                                                                                                                                                                                                                  |
| `S3_ACCESS_KEY`               | api                | `flower`                                                              | **required**                                                                               | Access key                                                                                                                                                                                                                                                          |
| `S3_SECRET_KEY`               | api                | `flower-secret`                                                       | **required**                                                                               | Secret key                                                                                                                                                                                                                                                          |
| `S3_FORCE_PATH_STYLE`         | api                | `true` when `S3_ENDPOINT` is set                                      | optional (`true` or `false`)                                                               | Bucket in the path (`host/bucket/key`, RustFS, MinIO) instead of the host name (AWS S3)                                                                                                                                                                             |
| `S3_PUBLIC_URL`               | api                | `<S3_ENDPOINT>/<S3_BUCKET>`                                           | **required**                                                                               | Base URL that serves `media/*` anonymously (bucket URL or a CDN); the API returns `S3_PUBLIC_URL/<key>`                                                                                                                                                             |
| `API_URL`                     | web, admin         | `http://localhost:3001`                                               | **required**                                                                               | API base URL used by server functions                                                                                                                                                                                                                               |
| `SITE_URL`                    | web                | `http://localhost:3000` outside production                            | **required** in production                                                                 | Public origin of the storefront for canonical URLs, `hreflang`, the sitemap and `robots.txt`; a trailing slash is dropped ([Storefront](../storefront/README.md#seo))                                                                                               |
| `MAP_TILE_URL`                | web                | `https://tile.openstreetmap.org/{z}/{x}/{y}.png`                      | optional                                                                                   | Raster tile URL template (`{z}`, `{x}`, `{y}`) of the delivery map on the checkout page ([Storefront](../storefront/README.md)); attribution is the OpenStreetMap one                                                                                               |
| `LOCALES`                     | api, web, admin    | `en,uk`                                                               | optional                                                                                   | Supported locales: comma-separated BCP 47 tags, canonicalized, deduplicated ([Localization](localization.md))                                                                                                                                                       |
| `DEFAULT_LOCALE`              | api, web, admin    | `en`                                                                  | optional                                                                                   | Fallback locale; must be one of `LOCALES`. The network setting `defaultLocale` wins when the app supports it                                                                                                                                                        |
| `PORT`                        | web (built server) | `3000`                                                                | optional                                                                                   | HTTP port of the built web server                                                                                                                                                                                                                                   |

An empty value (`FOO=` in `.env`) counts as not set. `apps/admin` reads `API_URL`, `LOCALES` and `DEFAULT_LOCALE` with the same meaning as the storefront ([Admin](../../apps/admin.md)); its dev port is 3002.

### `TRUST_PROXY`

A comma-separated list of `loopback`, `linklocal`, `uniquelocal`, IP addresses, or CIDR subnets with a prefix of at least 1 (`10.0.0.0/8`), or `off`. The default is `loopback` outside production and `off` in production, where the admin server, the storefront server (it forwards the visitor's address, [customers](../customers/README.md#limits)) and the reverse proxy must be listed explicitly. Rejected at startup, because they make a header any client can forge trusted: hop counts (`1`), `true`/`false`, `/0` subnets and IPv6 zone ids (`fe80::1%eth0`). Why it exists: [Sign-in and sessions](../identity/sessions.md#login-limits).

## How it works

- **API.** `AppConfigModule` (global) wraps `@nestjs/config` with `validate: parseEnv`, so validation runs when the module is created. `AppConfigService` is `ConfigService<Env, true>`: `get(…, { infer: true })` returns the parsed type, not `string | undefined`.
- **Startup errors.** Entry points create the app with `abortOnError: false` and the startup logger without the `error` level; `runOrExit()` in [`bootstrap.ts`](../../../apps/api/src/bootstrap.ts) prints the message once and exits. Without this Nest logs the validation message buried in a long stack trace.
- **Web.** The Nitro plugin `validate-env.ts`, registered in `vite.config.ts`, calls `getServerEnv()` when the server starts. Without it the environment would be checked only on the first request.

## Rules

- Code never reads `process.env` directly. oxlint `node/no-process-env` enforces it everywhere except `src/config/**`.
- Every variable has a schema entry; required-in-production values are checked in `superRefine`.
- No secrets in `.env.example` or in the repository.

## Adding a variable

1. Declare it in the app's schema (`env.schema.ts` or `env.server.ts`), with a development default if it has one.
2. Add it to [turbo.json](../../../turbo.json) → `passThroughEnv` for `dev` and `start`.
3. Add it to the table above and, if it has a local default, to [.env.example](../../../.env.example).
4. Cover new validation rules in `env.schema.spec.ts`.
