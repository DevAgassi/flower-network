# Roadmap & Feature Map

Single source of truth for modules, epics and features of the Omnichannel Flower Network.
Architecture: [docs/architecture.md](docs/architecture.md); decisions: [docs/decisions/](docs/decisions/README.md).

## How this file maps to the issue tracker

| Level | In this file | In GitHub |
|---|---|---|
| Stage | `S1`…`S6` | Milestone `Stage 1`…`Stage 6` |
| Module | `INV`, `ORD`, … | Label `module:inventory`, `module:orders`, … |
| Epic | `E_INV_S2` (module × stage) | Parent issue with sub-issues |
| Feature | `INV-01` | Sub-issue; title starts with the feature ID, e.g. `INV-01: Stock ledger core` |

Feature IDs are permanent. Never reuse or renumber an ID; mark dropped features as `dropped` instead.

The live status of every issue is the `Status` field on the [Project board](https://github.com/users/DevAgassi/projects/1). The `Status` column of the feature registry below only records `todo`, `done` or `dropped` and is updated in the pull request that finishes the feature. The `%% status` blocks in the diagrams are meant to be regenerated automatically from issue states.

## Board workflow

| Column | Meaning | How an issue gets here |
|---|---|---|
| **Backlog** | Not ready: details or decisions are missing, or the issue is still being written | Default for new issues |
| **Todo** | Ready to start: scope and acceptance are clear | Moved manually after refinement |
| **In Progress** | Being worked on | Moved by the assistant together with its epic when work starts |
| **Blocked** | Started, but stopped by a problem | Moved manually; a comment on the issue says what blocks it and what unblocks it. Returns to In Progress when resolved |
| **Done** | Reviewed by the owner, pushed, PR with `Closes #N` open or merged | Moved by the assistant when the owner says "commit and push"; merging the PR keeps it here |
| **Deployed on Stage** | Running on the staging environment | Not used: there is no staging server, releases are rehearsed locally and in CI |
| **Deployed on Prod** | Running in production | Not used yet — from the first release to the server |

```mermaid
flowchart LR
  Backlog --> Todo --> InProgress[In Progress] --> Done --> Stage[Deployed on Stage] --> Prod[Deployed on Prod]
  InProgress <--> Blocked
```

---

## 1. Module map

Solid arrow — synchronous call through the module's public service.
Dashed arrow — asynchronous event through the Transactional Outbox.
`identity` and `platform` are used by every module and are omitted for readability.

```mermaid
flowchart LR
  subgraph UI["Frontend (TanStack Start)"]
    STF[Storefront apps/web]
    ADM[Admin apps/admin]
    POSUI[POS apps/admin /pos]
  end

  subgraph Core["Backend modules (NestJS)"]
    LOC[locations]
    CAT[catalog]
    PRC[procurement]
    INV[inventory]
    CRT[cart]
    PRI[pricing]
    ORD[orders]
    PAY[payments]
    FUL[fulfillment]
    POS[pos]
    FSC[fiscal]
    NTF[notifications]
    ANL[analytics]
    CNT[content]
  end

  STF --> CAT & CRT & ORD & CNT
  ADM --> CAT & INV & PRC & ANL & CNT
  POSUI --> POS

  CAT --> LOC
  CNT --> CAT
  INV --> CAT & LOC
  PRC --> INV
  CRT --> CAT & INV & PRI
  PRI --> CAT
  ORD --> CRT & INV & FUL & PRI
  FUL --> LOC
  POS --> ORD & INV & PAY & FSC

  PAY -. PaymentCaptured .-> ORD
  PAY -. PaymentCaptured .-> FSC
  ORD -. OrderStatusChanged .-> NTF
  ORD -. OrderCompleted .-> ANL
  INV -. StockMoved .-> ANL
  FUL -. ShipmentStatusChanged .-> NTF
  ORD -. NewOnlineOrder .-> POS
```

---

## 2. Epics by stage

Each node is an epic (one parent issue). Colour reflects the epic status.

```mermaid
flowchart TB
  subgraph S1["Stage 1 · Infrastructure & Core"]
    E_PLT_S1["PLT · Platform"]
    E_IAM_S1["IAM · Auth & roles"]
  end

  subgraph S2["Stage 2 · Catalog, Inventory, Procurement"]
    E_LOC_S2["LOC · Locations"]
    E_PLT_S2["PLT · Seed data, localization, settings"]
    E_CAT_S2["CAT · Catalog & bouquets"]
    E_PRC_S2["PRC · Procurement"]
    E_INV_S2["INV · Inventory"]
    E_ADM_S2["ADM · Admin UI"]
  end

  subgraph S3["Stage 3 · Storefront, Checkout, Payments, Delivery"]
    E_STF_S3["STF · Storefront"]
    E_CRT_S3["CRT · Cart"]
    E_ORD_S3["ORD · Orders & reservations"]
    E_PAY_S3["PAY · Payments"]
    E_FUL_S3["FUL · Fulfillment"]
    E_NTF_S3["NTF · Notifications"]
    E_IAM_S3["IAM · Customers"]
    E_INV_S3["INV · Availability"]
    E_PRI_S3["PRI · Pricing & promotions"]
    E_PLT_S3["PLT · Translatable content"]
  end

  subgraph S4["Stage 4 · POS, Analytics, Hardening"]
    E_POS_S4["POS · Point of sale"]
    E_FSC_S4["FSC · Fiscal"]
    E_ORD_S4["ORD · Returns"]
    E_PAY_S4["PAY · Refunds"]
    E_ANL_S4["ANL · Analytics"]
    E_INV_S4["INV · Reconciliation"]
    E_PLT_S4["PLT · Load tests, deploy, setup"]
    E_ADM_S4["ADM · Docs editing"]
    E_IAM_S4["IAM · Customer accounts, more"]
    E_NTF_S4["NTF · SMS, Viber, reminders"]
    E_STF_S4["STF · Storefront resilience"]
    E_AI_S4["AI · Assistant"]
  end

  subgraph S5["Stage 5 · Storefront design"]
    E_STF_S5["STF · Storefront design"]
  end

  subgraph S6["Stage 6 · Content & SEO"]
    E_STF_S6["STF · Storefront SEO"]
    E_CNT_S6["CNT · Pages, articles, news"]
  end

  S1 --> S2 --> S3 --> S4 --> S5 --> S6

  classDef todo fill:#e5e7eb,stroke:#6b7280,color:#111827
  classDef wip fill:#fde68a,stroke:#b45309,color:#111827
  classDef done fill:#bbf7d0,stroke:#15803d,color:#111827
  classDef blocked fill:#fecaca,stroke:#b91c1c,color:#111827

  %% status:start
  class E_PLT_S1,E_IAM_S1,E_LOC_S2,E_PLT_S2,E_CAT_S2,E_PRC_S2,E_INV_S2,E_ADM_S2,E_STF_S3,E_CRT_S3,E_ORD_S3,E_PAY_S3,E_FUL_S3,E_NTF_S3,E_IAM_S3,E_INV_S3,E_PRI_S3,E_PLT_S3,E_POS_S4,E_FSC_S4,E_ORD_S4,E_PAY_S4,E_ANL_S4,E_INV_S4,E_PLT_S4,E_ADM_S4,E_AI_S4,E_IAM_S4,E_NTF_S4,E_STF_S4,E_STF_S5,E_STF_S6,E_CNT_S6 todo
  %% status:end
```

### Epic issues

<!-- epics:start -->
| Epic | Title | Issue |
|---|---|---|
| E_PLT_S1 | Platform | [#1](https://github.com/DevAgassi/flower-network/issues/1) |
| E_IAM_S1 | Auth & roles | [#2](https://github.com/DevAgassi/flower-network/issues/2) |
| E_LOC_S2 | Locations | [#3](https://github.com/DevAgassi/flower-network/issues/3) |
| E_PLT_S2 | Seed data, localization, settings | [#103](https://github.com/DevAgassi/flower-network/issues/103) |
| E_CAT_S2 | Catalog & bouquets | [#4](https://github.com/DevAgassi/flower-network/issues/4) |
| E_PRC_S2 | Procurement | [#5](https://github.com/DevAgassi/flower-network/issues/5) |
| E_INV_S2 | Inventory | [#6](https://github.com/DevAgassi/flower-network/issues/6) |
| E_ADM_S2 | Admin UI | [#7](https://github.com/DevAgassi/flower-network/issues/7) |
| E_STF_S3 | Storefront | [#8](https://github.com/DevAgassi/flower-network/issues/8) |
| E_CRT_S3 | Cart | [#9](https://github.com/DevAgassi/flower-network/issues/9) |
| E_ORD_S3 | Orders & reservations | [#10](https://github.com/DevAgassi/flower-network/issues/10) |
| E_PAY_S3 | Payments | [#11](https://github.com/DevAgassi/flower-network/issues/11) |
| E_FUL_S3 | Fulfillment | [#12](https://github.com/DevAgassi/flower-network/issues/12) |
| E_NTF_S3 | Notifications | [#13](https://github.com/DevAgassi/flower-network/issues/13) |
| E_IAM_S3 | Customers | [#14](https://github.com/DevAgassi/flower-network/issues/14) |
| E_INV_S3 | Availability | [#15](https://github.com/DevAgassi/flower-network/issues/15) |
| E_PRI_S3 | Pricing & promotions | [#82](https://github.com/DevAgassi/flower-network/issues/82) |
| E_PLT_S3 | Translatable content | [#109](https://github.com/DevAgassi/flower-network/issues/109) |
| E_POS_S4 | Point of sale | [#16](https://github.com/DevAgassi/flower-network/issues/16) |
| E_FSC_S4 | Fiscal | [#17](https://github.com/DevAgassi/flower-network/issues/17) |
| E_ORD_S4 | Returns | [#18](https://github.com/DevAgassi/flower-network/issues/18) |
| E_PAY_S4 | Refunds | [#19](https://github.com/DevAgassi/flower-network/issues/19) |
| E_ANL_S4 | Analytics | [#20](https://github.com/DevAgassi/flower-network/issues/20) |
| E_INV_S4 | Reconciliation | [#21](https://github.com/DevAgassi/flower-network/issues/21) |
| E_PLT_S4 | Load tests, deploy, setup | [#22](https://github.com/DevAgassi/flower-network/issues/22) |
| E_ADM_S4 | Docs editing | [#110](https://github.com/DevAgassi/flower-network/issues/110) |
| E_IAM_S4 | Customer accounts, more | [#179](https://github.com/DevAgassi/flower-network/issues/179) |
| E_NTF_S4 | SMS, Viber, reminders | [#180](https://github.com/DevAgassi/flower-network/issues/180) |
| E_STF_S4 | Storefront resilience | [#192](https://github.com/DevAgassi/flower-network/issues/192) |
| E_AI_S4 | Assistant | [#111](https://github.com/DevAgassi/flower-network/issues/111) |
| E_STF_S5 | Storefront design | [#249](https://github.com/DevAgassi/flower-network/issues/249) |
| E_STF_S6 | Storefront SEO | [#264](https://github.com/DevAgassi/flower-network/issues/264) |
| E_CNT_S6 | Pages, articles, news | [#265](https://github.com/DevAgassi/flower-network/issues/265) |
<!-- epics:end -->

---

## 3. Feature registry

The `Issue` column is filled in once the issue is created.

### Stage 1 · Infrastructure & Core

| ID | Epic | Feature | Depends on | Status | Issue |
|---|---|---|---|---|---|
| PLT-01 | E_PLT_S1 | `docker-compose`: PostgreSQL 17, pgAdmin, Redis, RustFS (S3), Prometheus, Grafana | — | done | [#23](https://github.com/DevAgassi/flower-network/issues/23) |
| PLT-02 | E_PLT_S1 | Monorepo: NestJS app, TanStack Start app, shared types package | — | done | [#24](https://github.com/DevAgassi/flower-network/issues/24) |
| PLT-03 | E_PLT_S1 | Drizzle (ADR-1): `DatabaseModule`, drizzle-kit migrations pipeline | PLT-02 | done | [#25](https://github.com/DevAgassi/flower-network/issues/25) |
| PLT-04 | E_PLT_S1 | Transactional outbox (@nestjs/outbox): PostgreSQL store, worker process, inbox | PLT-03 | done | [#26](https://github.com/DevAgassi/flower-network/issues/26) |
| PLT-05 | E_PLT_S1 | Structured logging (`pino`), OpenTelemetry tracing, metrics endpoint | PLT-02 | done | [#27](https://github.com/DevAgassi/flower-network/issues/27) |
| PLT-06 | E_PLT_S1 | OpenAPI generation and typed frontend client | PLT-02 | done | [#28](https://github.com/DevAgassi/flower-network/issues/28) |
| PLT-07 | E_PLT_S1 | CI: lint, typecheck, tests, migration check | PLT-02 | done | [#29](https://github.com/DevAgassi/flower-network/issues/29) |
| PLT-11 | E_PLT_S1 | Environment configuration: zod-validated env, development / production modes, `pnpm start` | PLT-02 | done | [#91](https://github.com/DevAgassi/flower-network/issues/91) |
| PLT-12 | E_PLT_S1 | Project documentation: `docs/` per module and service (reference, journal, role guides), `CLAUDE.md` | PLT-02 | done | [#94](https://github.com/DevAgassi/flower-network/issues/94) |
| IAM-01 | E_IAM_S1 | Staff users, authentication, sessions in Redis | PLT-03 | done | [#31](https://github.com/DevAgassi/flower-network/issues/31) |
| IAM-02 | E_IAM_S1 | Roles & permissions (owner, admin, florist, courier), `staff_locations` | IAM-01 | done | [#32](https://github.com/DevAgassi/flower-network/issues/32) |

### Stage 2 · Catalog, Inventory, Procurement

| ID | Epic | Feature | Depends on | Status | Issue |
|---|---|---|---|---|---|
| LOC-01 | E_LOC_S2 | Locations: stores & warehouses, coordinates, opening hours | PLT-03 | done | [#33](https://github.com/DevAgassi/flower-network/issues/33) |
| CAT-01 | E_CAT_S2 | Products & variants (master variant) | PLT-03 | done | [#34](https://github.com/DevAgassi/flower-network/issues/34) |
| CAT-02 | E_CAT_S2 | Taxonomies (multiple trees: category, occasion) and taxons on `ltree` | CAT-01 | done | [#35](https://github.com/DevAgassi/flower-network/issues/35) |
| CAT-03 | E_CAT_S2 | Option types / attributes | CAT-01 | done | [#36](https://github.com/DevAgassi/flower-network/issues/36) |
| CAT-04 | E_CAT_S2 | Prices in the network currency | CAT-01, PLT-17 | done | [#37](https://github.com/DevAgassi/flower-network/issues/37) |
| CAT-05 | E_CAT_S2 | Media upload to S3 storage | CAT-01, PLT-01 | done | [#38](https://github.com/DevAgassi/flower-network/issues/38) |
| CAT-06 | E_CAT_S2 | Bouquet composition (`variant_components`, `kit_type`) | CAT-01 | done | [#39](https://github.com/DevAgassi/flower-network/issues/39) |
| PRC-01 | E_PRC_S2 | Suppliers | PLT-03 | done | [#40](https://github.com/DevAgassi/flower-network/issues/40) |
| PRC-02 | E_PRC_S2 | Goods receipts with unit cost → `receipt` movement + batch | PRC-01, INV-01, INV-02 | done | [#43](https://github.com/DevAgassi/flower-network/issues/43) |
| INV-01 | E_INV_S2 | Stock ledger core: `location_stocks` + `stock_movements` in one transaction | LOC-01, CAT-01, PLT-04 | done | [#41](https://github.com/DevAgassi/flower-network/issues/41) |
| INV-02 | E_INV_S2 | Stock batches with FIFO consumption | INV-01 | done | [#42](https://github.com/DevAgassi/flower-network/issues/42) |
| INV-03 | E_INV_S2 | Write-offs with reasons, linked to batches | INV-02 | done | [#44](https://github.com/DevAgassi/flower-network/issues/44) |
| INV-04 | E_INV_S2 | Stock transfers: `draft → shipped → received → closed`, in-transit, losses | INV-01 | done | [#45](https://github.com/DevAgassi/flower-network/issues/45) |
| INV-05 | E_INV_S2 | Inventory counts and `count_adjustment` | INV-01 | done | [#46](https://github.com/DevAgassi/flower-network/issues/46) |
| INV-06 | E_INV_S2 | Bouquet assembly (`assembly_consume` / `assembly_produce`) | INV-02, CAT-06 | done | [#47](https://github.com/DevAgassi/flower-network/issues/47) |
| ADM-01 | E_ADM_S2 | Admin app `apps/admin` (ADR-14): login, layout, role-based navigation | IAM-02, PLT-15 | done | [#48](https://github.com/DevAgassi/flower-network/issues/48) |
| ADM-02 | E_ADM_S2 | Catalog and locations screens | ADM-01, CAT-01, CAT-02, LOC-01 | done | [#49](https://github.com/DevAgassi/flower-network/issues/49) |
| ADM-03 | E_ADM_S2 | Stock, suppliers and goods receipts screens | ADM-01, INV-02, PRC-02 | done | [#50](https://github.com/DevAgassi/flower-network/issues/50) |
| ADM-06 | E_ADM_S2 | Stock transfers and counts screens | ADM-03, INV-04, INV-05 | done | [#140](https://github.com/DevAgassi/flower-network/issues/140) |
| ADM-07 | E_ADM_S2 | Write-off and bouquet assembly screens | ADM-03, INV-03, INV-06 | done | [#141](https://github.com/DevAgassi/flower-network/issues/141) |
| ADM-04 | E_ADM_S2 | Documentation section: `docs/` rendered in the admin, filtered by role on the server | ADM-01, PLT-12 | done | [#95](https://github.com/DevAgassi/flower-network/issues/95) |
| PLT-08 | E_PLT_S2 | Seed data generator (locations, catalog, stock at volume) | LOC-01, CAT-01, INV-01 | done | [#30](https://github.com/DevAgassi/flower-network/issues/30) |
| PLT-15 | E_PLT_S2 | Localization foundation: locales, UI message catalogs, `Intl` formatting | PLT-02 | done | [#112](https://github.com/DevAgassi/flower-network/issues/112) |
| PLT-17 | E_PLT_S2 | Network settings: currency, country, time zone, default locale | PLT-15, ADM-01 | done | [#143](https://github.com/DevAgassi/flower-network/issues/143) |

### Stage 3 · Storefront, Checkout, Payments, Delivery

| ID | Epic | Feature | Depends on | Status | Issue |
|---|---|---|---|---|---|
| INV-07 | E_INV_S3 | Availability per location API (incl. computed `made_to_order` availability) | INV-01, CAT-06 | done | [#51](https://github.com/DevAgassi/flower-network/issues/51) |
| STF-01 | E_STF_S3 | Catalog pages: SSR, slugs, sitemap, typed search params | CAT-01…CAT-05, PLT-06, PLT-16 | done | [#52](https://github.com/DevAgassi/flower-network/issues/52) |
| STF-02 | E_STF_S3 | Filter by availability in a selected store | STF-01, INV-07 | done | [#53](https://github.com/DevAgassi/flower-network/issues/53) |
| STF-03 | E_STF_S3 | Checkout UI: pickup / delivery, recipient, card message, slot | CRT-01, FUL-01…FUL-04 | done | [#60](https://github.com/DevAgassi/flower-network/issues/60) |
| PRI-01 | E_PRI_S3 | Shared `PriceCalculator`: line totals, adjustments, delivery cost | CAT-04 | done | [#83](https://github.com/DevAgassi/flower-network/issues/83) |
| PRI-02 | E_PRI_S3 | Promo codes: promotions, rules, actions, coupon codes | PRI-01 | done | [#84](https://github.com/DevAgassi/flower-network/issues/84) |
| PRI-03 | E_PRI_S3 | Promotions screen in the admin: rules, actions, coupon codes | PRI-02, ADM-01 | done | [#175](https://github.com/DevAgassi/flower-network/issues/175) |
| CRT-01 | E_CRT_S3 | Cart module: PostgreSQL `carts` / `cart_items` behind `CartRepository`, expiry cleanup, re-check at checkout (ADR-9) | CAT-04, INV-07, PRI-01 | done | [#54](https://github.com/DevAgassi/flower-network/issues/54) |
| ORD-01 | E_ORD_S3 | Order model: `number`, `token`, items snapshot (incl. cost), adjustments by level & source | CRT-01 | done | [#55](https://github.com/DevAgassi/flower-network/issues/55) |
| ORD-05 | E_ORD_S3 | State change history (`state_changes`) for orders, payments, shipments | ORD-02 | done | [#85](https://github.com/DevAgassi/flower-network/issues/85) |
| ORD-06 | E_ORD_S3 | Denormalized order totals recalculated only by `OrderUpdater` | ORD-01, PRI-01 | done | [#86](https://github.com/DevAgassi/flower-network/issues/86) |
| ORD-02 | E_ORD_S3 | State machines: `state`, `payment_state`, `shipment_state` | ORD-01 | done | [#61](https://github.com/DevAgassi/flower-network/issues/61) |
| ORD-03 | E_ORD_S3 | Stock reservations: pickup hold, expiry sweep, `pickup_expired` | ORD-02, INV-01 | done | [#62](https://github.com/DevAgassi/flower-network/issues/62) |
| PAY-01 | E_PAY_S3 | Payments model and `PaymentProvider` interface | ORD-01 | done | [#63](https://github.com/DevAgassi/flower-network/issues/63) |
| PAY-02 | E_PAY_S3 | ADR-4: provider integration, idempotent webhooks (`payment_events`) | PAY-01, PLT-04 | done | [#64](https://github.com/DevAgassi/flower-network/issues/64) |
| FUL-01 | E_FUL_S3 | Shipments: pickup / courier, single fulfilling location (ADR-2) | ORD-01, LOC-01 | done | [#56](https://github.com/DevAgassi/flower-network/issues/56) |
| FUL-02 | E_FUL_S3 | Delivery zones & pricing (ADR-8), `shipping_rates` with selected rate | FUL-01 | done | [#57](https://github.com/DevAgassi/flower-network/issues/57) |
| FUL-03 | E_FUL_S3 | Delivery time slots with capacity | FUL-01 | done | [#58](https://github.com/DevAgassi/flower-network/issues/58) |
| FUL-04 | E_FUL_S3 | Recipient fields, card message, anonymous delivery | FUL-01 | done | [#59](https://github.com/DevAgassi/flower-network/issues/59) |
| NTF-01 | E_NTF_S3 | ADR-5: `NotificationChannel` interface, templates | PLT-04 | done | [#65](https://github.com/DevAgassi/flower-network/issues/65) |
| NTF-02 | E_NTF_S3 | Order & shipment status triggers | NTF-01, ORD-02 | done | [#66](https://github.com/DevAgassi/flower-network/issues/66) |
| IAM-03 | E_IAM_S3 | ADR-3: guest checkout by phone, optional customer account | IAM-01 | done | [#67](https://github.com/DevAgassi/flower-network/issues/67) |
| PLT-16 | E_PLT_S3 | Translatable catalog and location content (ADR-13) | PLT-15, CAT-01, CAT-02, CAT-03, LOC-01 | done | [#113](https://github.com/DevAgassi/flower-network/issues/113) |

### Stage 4 · POS, Analytics, Hardening

| ID | Epic | Feature | Depends on | Status | Issue |
|---|---|---|---|---|---|
| POS-01 | E_POS_S4 | POS quick sale (orders channel `pos`) | ORD-02, IAM-02 | done | [#68](https://github.com/DevAgassi/flower-network/issues/68) |
| POS-02 | E_POS_S4 | Cash shifts and cash operations | POS-01 | done | [#69](https://github.com/DevAgassi/flower-network/issues/69) |
| POS-03 | E_POS_S4 | Real-time online order feed (SSE) and assembling workflow | ORD-02, PLT-04 | done | [#70](https://github.com/DevAgassi/flower-network/issues/70) |
| POS-04 | E_POS_S4 | Custom bouquet at POS (components consumed from stock) | POS-01, INV-06 | done | [#71](https://github.com/DevAgassi/flower-network/issues/71) |
| POS-05 | E_POS_S4 | Pickup handover with pay-on-pickup | POS-01, ORD-03 | done | [#72](https://github.com/DevAgassi/flower-network/issues/72) |
| POS-06 | E_POS_S4 | Discounts, promo codes and florist fee at the counter | POS-04, POS-07, PRI-02 | done | [#278](https://github.com/DevAgassi/flower-network/issues/278) |
| POS-07 | E_POS_S4 | Cash rounding at the counter | POS-02, FSC-03 | done | [#212](https://github.com/DevAgassi/flower-network/issues/212) |
| FSC-01 | E_FSC_S4 | `FiscalProvider` interface + stub implementation | PAY-01 | done | [#73](https://github.com/DevAgassi/flower-network/issues/73) |
| FSC-02 | E_FSC_S4 | Fiscal receipts of online payments and refunds | FSC-01, PAY-03 | done | [#209](https://github.com/DevAgassi/flower-network/issues/209) |
| FSC-03 | E_FSC_S4 | Real PRRO provider (Checkbox) | FSC-01 | done | [#210](https://github.com/DevAgassi/flower-network/issues/210) |
| ORD-04 | E_ORD_S4 | Returns: authorizations, return items, reasons; restock or write-off | ORD-02, INV-03 | done | [#74](https://github.com/DevAgassi/flower-network/issues/74) |
| ORD-07 | E_ORD_S4 | Trigram indexes (`pg_trgm`) for the staff order search | ADM-08 | done | [#228](https://github.com/DevAgassi/flower-network/issues/228) |
| ORD-08 | E_ORD_S4 | Captcha at the checkout | IAM-04 | todo | [#289](https://github.com/DevAgassi/flower-network/issues/289) |
| PAY-03 | E_PAY_S4 | Refunds | PAY-02, ORD-04 | done | [#75](https://github.com/DevAgassi/flower-network/issues/75) |
| PAY-04 | E_PAY_S4 | monobank (Plata by mono) payment provider | PAY-02 | done | [#167](https://github.com/DevAgassi/flower-network/issues/167) |
| PAY-05 | E_PAY_S4 | WayForPay payment provider | PAY-02 | done | [#168](https://github.com/DevAgassi/flower-network/issues/168) |
| PAY-06 | E_PAY_S4 | Received returns awaiting a refund | PAY-03 | done | [#206](https://github.com/DevAgassi/flower-network/issues/206) |
| ANL-01 | E_ANL_S4 | Materialized views + concurrent refresh cron | ORD-02, INV-03 | done | [#76](https://github.com/DevAgassi/flower-network/issues/76) |
| ANL-02 | E_ANL_S4 | Rollup table via outbox, idempotent increments | PLT-04, ORD-02 | done | [#77](https://github.com/DevAgassi/flower-network/issues/77) |
| ANL-03 | E_ANL_S4 | Owner dashboard: sales, margin, waste in UAH | ANL-01, ANL-02 | done | [#78](https://github.com/DevAgassi/flower-network/issues/78) |
| ANL-04 | E_ANL_S4 | Charts on the owner dashboard | ANL-03 | done | [#280](https://github.com/DevAgassi/flower-network/issues/280) |
| INV-08 | E_INV_S4 | Nightly ledger reconciliation job | INV-01 | done | [#79](https://github.com/DevAgassi/flower-network/issues/79) |
| PLT-09 | E_PLT_S4 | k6 load tests incl. concurrent POS + online sale of the last item; cart storage benchmark (PostgreSQL vs Redis) | POS-01, ORD-03 | done | [#80](https://github.com/DevAgassi/flower-network/issues/80) |
| PLT-10 | E_PLT_S4 | ADR-7: deployment target, PostgreSQL backups | — | done | [#81](https://github.com/DevAgassi/flower-network/issues/81) |
| PLT-13 | E_PLT_S4 | NestJS spans in traces | PLT-05 | done | [#98](https://github.com/DevAgassi/flower-network/issues/98) |
| PLT-14 | E_PLT_S4 | Retire `init.md`: migrate spec, rules and ADRs into `docs/` and `CLAUDE.md`, then delete it | — | done | [#99](https://github.com/DevAgassi/flower-network/issues/99) |
| PLT-18 | E_PLT_S4 | First-run setup wizard: network settings, first owner, optional demo data | PLT-17, PLT-10 | done | [#144](https://github.com/DevAgassi/flower-network/issues/144) |
| PLT-19 | E_PLT_S4 | Base currency change in a maintenance window | PLT-17, ORD-06, PAY-02 | todo | [#147](https://github.com/DevAgassi/flower-network/issues/147) |
| PLT-20 | E_PLT_S4 | Seed: stock targets from simulated demand | PLT-08, POS-01 | done | [#190](https://github.com/DevAgassi/flower-network/issues/190) |
| PLT-21 | E_PLT_S4 | Seed: online orders through checkout | PLT-20, POS-05 | done | [#196](https://github.com/DevAgassi/flower-network/issues/196) |
| PLT-22 | E_PLT_S4 | Rate limits on public API routes; private `/metrics` | PLT-05, IAM-03 | done | [#220](https://github.com/DevAgassi/flower-network/issues/220) |
| PLT-23 | E_PLT_S4 | Monitoring page in the admin: services, metrics, alerts, local mail | PLT-05, ADM-01, ANL-04 | done | [#281](https://github.com/DevAgassi/flower-network/issues/281) |
| PLT-24 | E_PLT_S4 | Security audit before launch | PLT-10, PLT-22, IAM-05 | done | [#285](https://github.com/DevAgassi/flower-network/issues/285) |
| PLT-25 | E_PLT_S4 | Content Security Policy of the storefront and the admin | PLT-24 | todo | [#287](https://github.com/DevAgassi/flower-network/issues/287) |
| ADM-05 | E_ADM_S4 | Edit documentation in the admin: saving a page opens a GitHub pull request with the change | ADM-04 | done | [#114](https://github.com/DevAgassi/flower-network/issues/114) |
| ADM-08 | E_ADM_S4 | Orders screen in the admin: list, detail, transitions | ORD-02, ADM-01 | done | [#225](https://github.com/DevAgassi/flower-network/issues/225) |
| AI-01 | E_AI_S4 | AI foundation: provider settings, assistant tools, MCP server | STF-01, INV-07, CAT-04 | todo | [#115](https://github.com/DevAgassi/flower-network/issues/115) |
| AI-02 | E_AI_S4 | Storefront AI chat (hidden while AI is off) | AI-01, PLT-15 | todo | [#116](https://github.com/DevAgassi/flower-network/issues/116) |
| AI-03 | E_AI_S4 | Assistant eval set: choose model and settings by measured quality and cost | AI-02 | todo | [#117](https://github.com/DevAgassi/flower-network/issues/117) |
| AI-04 | E_AI_S4 | Staff assistant in the admin: answers from `docs/` filtered by the user's role, with links | AI-01, ADM-04 | todo | [#118](https://github.com/DevAgassi/flower-network/issues/118) |
| IAM-04 | E_IAM_S4 | Captcha on customer sign-in (Cloudflare Turnstile) | IAM-03 | done | [#181](https://github.com/DevAgassi/flower-network/issues/181) |
| NTF-03 | E_NTF_S4 | SMS / Viber notification channel | NTF-01 | done | [#182](https://github.com/DevAgassi/flower-network/issues/182) |
| NTF-04 | E_NTF_S4 | "Pickup hold expires soon" reminder | NTF-02, ORD-03 | done | [#203](https://github.com/DevAgassi/flower-network/issues/203) |
| IAM-05 | E_IAM_S4 | Customer sign-in by phone: one-time link by SMS / Viber | IAM-03, NTF-03 | done | [#183](https://github.com/DevAgassi/flower-network/issues/183) |
| IAM-06 | E_IAM_S4 | Saved delivery addresses and recipients in the customer account | IAM-03, FUL-04 | done | [#184](https://github.com/DevAgassi/flower-network/issues/184) |
| IAM-07 | E_IAM_S4 | Cart tied to the customer account (across devices) | IAM-03, CRT-01 | done | [#185](https://github.com/DevAgassi/flower-network/issues/185) |
| IAM-08 | E_IAM_S4 | Customers screen in the admin: list, search, orders | IAM-03, ADM-01 | done | [#186](https://github.com/DevAgassi/flower-network/issues/186) |
| IAM-09 | E_IAM_S4 | Second sign-in contact of an account (email and phone), joining two accounts of one person | IAM-05 | done | [#236](https://github.com/DevAgassi/flower-network/issues/236) |
| IAM-10 | E_IAM_S4 | Two-factor sign-in for staff, owner and admin first | PLT-24 | todo | [#288](https://github.com/DevAgassi/flower-network/issues/288) |
| STF-04 | E_STF_S4 | Storefront error page when the API is unreachable | STF-01 | done | [#193](https://github.com/DevAgassi/flower-network/issues/193) |

### Stage 5 · Storefront design

| ID | Epic | Feature | Depends on | Status | Issue |
|---|---|---|---|---|---|
| STF-05 | E_STF_S5 | Storefront design: tokens, navigation, product card, stores page | STF-04 | done | [#250](https://github.com/DevAgassi/flower-network/issues/250) |
| STF-06 | E_STF_S5 | Home page by the design | STF-05 | done | [#251](https://github.com/DevAgassi/flower-network/issues/251) |
| STF-07 | E_STF_S5 | Product page by the design | STF-05 | done | [#252](https://github.com/DevAgassi/flower-network/issues/252) |
| STF-08 | E_STF_S5 | Listing, cart, checkout and account by the design | STF-05 | done | [#253](https://github.com/DevAgassi/flower-network/issues/253) |
| STF-09 | E_STF_S5 | Listing filters: apply at once, groups that fold, styled fields | STF-05 | done | [#257](https://github.com/DevAgassi/flower-network/issues/257) |
| STF-10 | E_STF_S5 | Listing: price filter and sorting by price | STF-09 | done | [#259](https://github.com/DevAgassi/flower-network/issues/259) |
| STF-11 | E_STF_S5 | Listing: filter by categories of several trees | STF-10 | done | [#261](https://github.com/DevAgassi/flower-network/issues/261) |

### Stage 6 · Content & SEO

| ID | Epic | Feature | Depends on | Status | Issue |
|---|---|---|---|---|---|
| STF-12 | E_STF_S6 | Structured data (JSON-LD): product, breadcrumbs, stores | STF-07 | done | [#266](https://github.com/DevAgassi/flower-network/issues/266) |
| STF-13 | E_STF_S6 | Address search in the checkout and the address book | STF-03, IAM-06 | done | [#286](https://github.com/DevAgassi/flower-network/issues/286) |
| CNT-01 | E_CNT_S6 | Content module: pages of blocks, drafts, scheduled publishing, translations | PLT-16, STF-06 | done | [#267](https://github.com/DevAgassi/flower-network/issues/267) |
| CNT-02 | E_CNT_S6 | Page editor in the admin | CNT-01, ADM-01 | done | [#268](https://github.com/DevAgassi/flower-network/issues/268) |
| CNT-03 | E_CNT_S6 | Information pages: delivery and payment, returns, contacts | CNT-02 | done | [#269](https://github.com/DevAgassi/flower-network/issues/269) |
| CNT-04 | E_CNT_S6 | Articles: rubrics, tags, links with categories and products | CNT-03 | done | [#270](https://github.com/DevAgassi/flower-network/issues/270) |
| CNT-05 | E_CNT_S6 | Holiday calendar: when flowers are given, by country | CNT-04 | done | [#271](https://github.com/DevAgassi/flower-network/issues/271) |
| CNT-06 | E_CNT_S6 | News | CNT-04 | done | [#272](https://github.com/DevAgassi/flower-network/issues/272) |
| CNT-07 | E_CNT_S6 | AI drafts of articles, published only by a person | CNT-04, AI-01 | todo | [#273](https://github.com/DevAgassi/flower-network/issues/273) |
