---
title: Architecture
module: architecture
kind: reference
audience: [developer]
---

# Architecture

The decisions that shape the code base, the tech stack and the module map. Single decisions with their options are recorded as [ADRs](decisions/README.md). What the product is for: [Product overview](product/overview.md).

## Why no ready-made platform

The project does not build on a ready-made CMS or headless box (OpenCart, Directus, Vendure).

- Ready-made platforms limit complex business logic: SKU matrices, transactional stock reservation, custom analytics, a POS interface.
- At the start they save time, but after 1 to 2 years of growth they lead to expensive refactoring and workarounds.

## Modular monolith

The backend is one project, split strictly into isolated business modules, and API-first.

- A module never queries another module's tables. Modules talk through public services or internal events ([Events through the outbox](#events-through-the-outbox)). A `*.schema.ts` may import another module's table only to declare a foreign key ([ADR-1](decisions/ADR-001-orm-drizzle.md)).
- When load grows, any module (for example `inventory` or `orders`) can be moved into its own microservice without rewriting its logic.
- **The only exception is the `analytics` module.** It may read other modules' tables only through read-only materialized views. The exception is deliberate: it avoids building a separate data pipeline at the start. It applies from ANL-01 ([#76](https://github.com/DevAgassi/flower-network/issues/76)); the module does not exist yet.

The module map is in [Backend modules](#backend-modules).

## Stateless processes

- No local files on a server: media live in S3-compatible storage ([ADR-11](decisions/ADR-011-rustfs-local-s3.md)).
- Sessions live in Redis ([sessions](modules/identity/sessions.md)).
- The cart is a separate module stored in PostgreSQL behind `CartRepository` ([ADR-9](decisions/ADR-009-cart-module.md)). This does not break the principle: no state is kept in process memory or in server files.
- Restart and scaling are done by Docker or an orchestrator, one process per container; a process manager such as PM2 is not used.

## Events through the outbox

`@nestjs/event-emitter` works in process memory, so an event is lost when the process fails after the commit. Every domain event is therefore written to the outbox in the **same transaction** as the business change (`outbox.add(tx, …)`) and delivered after commit by a relay. Consumers are idempotent. The implementation is the official `@nestjs/outbox` package, which replaced the original plan of own `outbox_events` tables and a BullMQ relay ([ADR-12](decisions/ADR-012-transactional-outbox.md)). How it works in code: [Outbox](modules/platform/outbox.md).

This is also what makes it possible to move a module into a microservice later (outbox to a message broker) without changing business code.

## Stock ledger as the source of truth

The `stock_movements` journal is the source of truth for stock. `location_stocks.physical_qty` is a derived cache, updated in the same transaction as the movement record. Details: [Stock ledger](modules/inventory/ledger.md). Planned: a nightly reconciliation of `location_stocks` with the sum of movements, INV-08 ([#79](https://github.com/DevAgassi/flower-network/issues/79)).

## Tech stack

Verified against the `package.json` files and `compose.yaml`.

**Frontend** ([ADR-14](decisions/ADR-014-admin-app.md)): `apps/web` is the storefront; `apps/admin` is the admin panel and the florist's POS `/pos`.

- TanStack Start (Vite, Nitro, TanStack Router, TanStack Query).
- URL search parameters are strictly typed and hold the filters of the catalog and of availability by shop.
- UI: Tailwind CSS 4 and Shadcn-style components (`components.json`, `class-variance-authority`, Radix in the admin). TanStack Table is a dependency of the storefront.
- Public catalog pages are server-rendered (SEO: slugs, `sitemap.xml`, meta tags). The admin has no page SSR (SPA mode); its session lives in an httpOnly cookie on its server. See [Web](apps/web.md) and [Admin](apps/admin.md).

**Backend**

- NestJS 12 (TypeScript, ESM) as a modular monolith.
- Events between modules: `@nestjs/outbox` ([ADR-12](decisions/ADR-012-transactional-outbox.md)). A `worker` process (same code, no HTTP) publishes messages and runs scheduled tasks (`@nestjs/schedule`).
- Delayed jobs: BullMQ on Redis, added with the first feature that needs it. It is not used yet.
- Real-time notifications to the shops (new online orders): server-sent events fed by the `orders.state-changed` outbox event through Redis pub/sub ([Order feed](modules/pos/order-feed.md)).
- ORM and migrations: Drizzle ORM and drizzle-kit ([ADR-1](decisions/ADR-001-orm-drizzle.md)).

**Monorepo** ([ADR-10](decisions/ADR-010-monorepo.md)): pnpm 12 workspaces and Turborepo 2. Apps: `apps/api`, `apps/web`, `apps/admin`. Shared code: `packages/*`. See [Monorepo](modules/platform/monorepo.md).

**Configuration:** `NODE_ENV` is `development`, `test` or `production`. Environment variables are validated by a zod schema at startup. Development reads `.env`; production reads real variables only. See [Configuration](modules/platform/configuration.md).

**API contract:** requests and responses are zod schemas (NestJS 12 Standard Schema). The OpenAPI document is generated from NestJS into the committed `apps/api/openapi.json`; a typed client (`openapi-typescript`, `openapi-fetch`) is generated into `@flower/api-client`. See [API contract](modules/platform/api-contract.md).

**Data and infrastructure** (Docker Compose, [Local infrastructure](modules/platform/local-infrastructure.md))

- PostgreSQL 17, the main relational database.
- Redis: sessions, pub/sub for the order feed.
- RustFS: local S3-compatible storage ([ADR-11](decisions/ADR-011-rustfs-local-s3.md)); production may use any S3 provider.
- pgAdmin, Mailpit (local mail), Prometheus, Grafana and Jaeger for local work.
- Meilisearch (faceted search) is optional at scale and is not used.

**Observability:** structured JSON logs (pino) with request and trace ids, OpenTelemetry tracing, Prometheus metrics, Grafana. See [Observability](modules/platform/observability.md).

**Quality and delivery:** oxlint, Vitest, Prettier; CI on GitHub Actions ([CI](process/ci.md)); load tests with k6 are planned with PLT-09 ([#80](https://github.com/DevAgassi/flower-network/issues/80)). PostgreSQL backups belong to the deployment decision, [ADR-7](decisions/ADR-007-deployment-target.md).

## Backend modules

Each module is a folder in `apps/api/src/` with its docs in `docs/modules/<module>/`.

| Module          | Responsibility                                                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `platform`      | outbox, logging, configuration, health checks ([docs](modules/platform/README.md))                                                                                                                                                                                       |
| `identity`      | staff users, authentication, roles, staff-to-location links ([docs](modules/identity/README.md))                                                                                                                                                                         |
| `customers`     | customer accounts and sign-in, guest orders ([docs](modules/customers/README.md))                                                                                                                                                                                        |
| `locations`     | stores and warehouses, coordinates, opening hours ([docs](modules/locations/README.md))                                                                                                                                                                                  |
| `catalog`       | products, variants, taxons, prices, media, bouquet composition ([docs](modules/catalog/README.md))                                                                                                                                                                       |
| `procurement`   | suppliers, goods receipts, cost ([docs](modules/procurement/README.md))                                                                                                                                                                                                  |
| `inventory`     | stock, movement ledger, batches, write-offs, transfers, counts, assembly ([docs](modules/inventory/README.md))                                                                                                                                                           |
| `cart`          | the cart (PostgreSQL behind `CartRepository`), expiry cleanup ([docs](modules/cart/README.md))                                                                                                                                                                           |
| `pricing`       | `PriceCalculator` (shared by `cart` and `orders`), promotions ([docs](modules/pricing/README.md))                                                                                                                                                                        |
| `orders`        | orders, state machine, state history, totals (`OrderUpdater`), reservations ([docs](modules/orders/README.md))                                                                                                                                                           |
| `payments`      | payments, webhooks ([docs](modules/payments/README.md))                                                                                                                                                                                                                  |
| `fulfillment`   | shipments, pickup, delivery, zones, slots, recipient ([docs](modules/fulfillment/README.md))                                                                                                                                                                             |
| `pos`           | cash shifts, cash operations, real-time order feed ([docs](modules/pos/README.md))                                                                                                                                                                                       |
| `notifications` | channels and templates of customer notifications ([docs](modules/notifications/README.md))                                                                                                                                                                               |
| `fiscal`        | tax-register interface and a stub. Planned: FSC-01 ([#73](https://github.com/DevAgassi/flower-network/issues/73))                                                                                                                                                        |
| `analytics`     | materialized views, rollup tables, owner dashboard. Planned: ANL-01 to ANL-03 ([#76](https://github.com/DevAgassi/flower-network/issues/76), [#77](https://github.com/DevAgassi/flower-network/issues/77), [#78](https://github.com/DevAgassi/flower-network/issues/78)) |

Supporting folders in `apps/api/src/` that are not business modules: `settings` ([docs](modules/platform/settings.md)), `i18n` ([docs](modules/platform/localization.md)), `state-changes` (history of order, payment and shipment transitions), `storage` (S3), `storefront` ([docs](modules/storefront/README.md)), `observability`, `openapi`, `health`, `database`, `outbox`, `redis` and `config`. Refunds and returns are planned (PAY-03 [#75](https://github.com/DevAgassi/flower-network/issues/75), ORD-04 [#74](https://github.com/DevAgassi/flower-network/issues/74)); customer addresses are planned in IAM-06 ([#184](https://github.com/DevAgassi/flower-network/issues/184)).

## Analytics

Heavy aggregate queries (`SUM`, `COUNT`, `GROUP BY`) on the live tables `orders` and `stock_movements` are forbidden in the owner's admin screens. Reports use materialized views refreshed in the background, and light rollup tables updated by an increment from an outbox consumer. The `analytics` module owns them ([exception to module isolation](#modular-monolith)). Planned: ANL-01 to ANL-03 ([#76](https://github.com/DevAgassi/flower-network/issues/76), [#77](https://github.com/DevAgassi/flower-network/issues/77), [#78](https://github.com/DevAgassi/flower-network/issues/78)). Lists in the API follow the same rule: cursor pagination, no `OFFSET` scans and no `COUNT(*)` on live tables ([API contract](modules/platform/api-contract.md)).

## Data model reference: Spree Commerce

The relational model takes the architecture of **Spree Commerce**, an industry standard for complex e-commerce, adapted to a network of shops. The conventions are in [Database conventions](modules/platform/database.md#conventions); the design of each domain is in its module doc.

**Taken from Spree**

| Spree element                                                               | Where it lives                                                                                             |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `products` / `variants` with a master variant, a separate `prices` table    | [Catalog](modules/catalog/products.md), [Prices](modules/catalog/prices.md)                                |
| `taxonomies`, several independent category trees                            | [Taxonomies](modules/catalog/taxonomies.md)                                                                |
| `stock_locations`, `stock_items`, `stock_movements`, `stock_transfers`      | [Inventory](modules/inventory/README.md)                                                                   |
| Source document of a stock movement (`originator`)                          | `source_type` / `source_id` with a check in code ([conventions](modules/platform/database.md#conventions)) |
| Three independent order states: `state`, `payment_state`, `shipment_state`  | [Order states](modules/orders/order-states.md)                                                             |
| `state_changes`, the history of state transitions                           | [Conventions](modules/platform/database.md#conventions)                                                    |
| Human-readable document `number`, a guest `token`                           | [Orders](modules/orders/orders.md)                                                                         |
| Denormalised order totals and a single updater                              | [Orders](modules/orders/orders.md)                                                                         |
| Price and cost snapshot in the order line                                   | [Orders](modules/orders/orders.md)                                                                         |
| `adjustments` tied to an order, line or shipment, with a source             | [Orders](modules/orders/orders.md)                                                                         |
| `promotions`, rules, actions, codes                                         | [Promotions](modules/pricing/promotions.md)                                                                |
| `shipments` with a shipping location, `shipping_rates` with a selected rate | [Shipments](modules/fulfillment/shipments.md)                                                              |
| `payments`, `refunds`, provider response log                                | [Payments](modules/payments/payments.md); refunds planned, PAY-03                                          |
| Returns: `return_authorizations`, `return_items`, `refunds`, reason lists   | Planned: ORD-04 ([#74](https://github.com/DevAgassi/flower-network/issues/74))                             |
| `deleted_at` (soft delete), `public_metadata` / `private_metadata`          | [Conventions](modules/platform/database.md#conventions)                                                    |

**Not taken**

| Spree element                                                                   | Why                                                                                     |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| The cart as an order (`state = cart`) and checkout steps stored in the database | The cart is a separate module ([ADR-9](decisions/ADR-009-cart-module.md))               |
| Delivery zones by country and region (`zones`, `zone_members`)                  | Delivery inside a city is a radius ([ADR-8](decisions/ADR-008-delivery-zones.md))       |
| Polymorphic links without a foreign key                                         | Integrity must be guaranteed ([conventions](modules/platform/database.md#conventions))  |
| `inventory_units` (a record per item)                                           | Unnecessary for flowers sold by piece; `stock_reservations` cover the task              |
| Stock is decremented only when the order completes, with no reservation         | A reservation is needed at checkout ([Reservations](modules/inventory/reservations.md)) |
| Nested sets (`lft` / `rgt`) for the category tree                               | `ltree` is simpler in PostgreSQL ([Taxonomies](modules/catalog/taxonomies.md))          |

**Not in Spree (our own part):** reservation at checkout, FIFO batches, bouquet kits (a separate extension in Spree), stock counts, POS and cash shifts, delivery slots, recipient and card message.
