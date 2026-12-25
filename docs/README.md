---
title: How the documentation is organised
module: docs
kind: process
audience: [developer]
---

# Documentation

Project documentation lives here, next to the code, and changes in the same pull request as the code it describes. The admin panel shows these files to staff in its **Documentation** section, each role seeing its own part ([Admin](apps/admin.md#documentation-section)).

What is **not** here:

- the architecture and its decisions live here too: [Architecture](architecture.md), [Decisions](decisions/README.md) (not a separate spec);
- the plan and feature registry — [ROADMAP.md](../ROADMAP.md);
- setup in five commands — [README.md](../README.md).

## Decisions

Agreed with the project owner (2026-11-21):

- **One language — English** — for every document, including guides for staff. Staff read guides in the admin and translate the page in the browser when needed. One language keeps documents in sync and the project readable for an international team.
- **The repository is public.** Documentation and guides stay general — how the product works, not one business's internal procedures, supplier terms or figures. A business that adopts the product clones the repository and adds its private parts there.
- **Documents live in the repository** as Markdown and change through pull requests, in the same PR as the code they describe. The admin has an editor that turns a changed page into a GitHub pull request ([ADR-18](decisions/ADR-018-docs-editing.md)); the repository stays the single source, and documents are never stored in the database.
- **Shown in one place:** the admin's documentation section (ADM-04) renders these files, technical documents and staff guides together, each role seeing the documents whose `audience` lists it. No separate documentation site and no new service: the files ship inside the admin app.

## Layout

```
docs/
  README.md                this file
  architecture.md          architecture, tech stack, module map
  product/                 what the product is for
  decisions/               ADRs: one file per architecture decision, with an index
  _templates/              starting points; copy, never link
  modules/<module>/        one folder per roadmap module (platform, inventory, orders, …)
    README.md              overview: purpose, pieces, how they fit, links
    <topic>.md             reference for one piece (configuration, database, outbox, …)
    journal.md             problems we hit and how we solved them
    guides/<task>.md       step-by-step instructions for one task of one role
  apps/                    one file per deployable process group: api.md (API + worker), web.md, admin.md
  process/                 how we work: issues, branches, PRs, board; its own journal
```

A module folder is created by the first feature of that module. Folder names are the module names from [roadmap.config.json](../roadmap.config.json) (`platform`, `identity`, `inventory`, …).

## Index

- **Product:** [Overview](product/overview.md) · [Storefront design brief](product/storefront-design-brief.md)
- **Architecture:** [Architecture](architecture.md)
- **Decisions:** [ADR index](decisions/README.md) · [ADR-1](decisions/ADR-001-orm-drizzle.md) · [ADR-2](decisions/ADR-002-one-location-per-order.md) · [ADR-3](decisions/ADR-003-guest-orders-and-customer-accounts.md) · [ADR-4](decisions/ADR-004-payment-providers.md) · [ADR-5](decisions/ADR-005-notification-channels.md) · [ADR-6](decisions/ADR-006-pickup-hold.md) · [ADR-7](decisions/ADR-007-deployment-target.md) · [ADR-8](decisions/ADR-008-delivery-zones.md) · [ADR-9](decisions/ADR-009-cart-module.md) · [ADR-10](decisions/ADR-010-monorepo.md) · [ADR-11](decisions/ADR-011-rustfs-local-s3.md) · [ADR-12](decisions/ADR-012-transactional-outbox.md) · [ADR-13](decisions/ADR-013-content-translations.md) · [ADR-14](decisions/ADR-014-admin-app.md) · [ADR-15](decisions/ADR-015-phone-messages.md) · [ADR-16](decisions/ADR-016-phone-sign-in.md) · [ADR-17](decisions/ADR-017-second-contact.md) · [ADR-18](decisions/ADR-018-docs-editing.md)
- **Platform:** [Overview](modules/platform/README.md) · [Monorepo](modules/platform/monorepo.md) · [Configuration](modules/platform/configuration.md) · [Localization](modules/platform/localization.md) · [Database](modules/platform/database.md) · [Outbox](modules/platform/outbox.md) · [API contract](modules/platform/api-contract.md) · [Observability](modules/platform/observability.md) · [Rate limits](modules/platform/rate-limits.md) · [Load tests](modules/platform/load-tests.md) · [Deployment](modules/platform/deployment.md) · [Backups](modules/platform/backups.md) · [Runbook](modules/platform/runbook.md) · [Security](modules/platform/security.md) · [Local infrastructure](modules/platform/local-infrastructure.md) · [Seed data](modules/platform/seed-data.md) · [Seed invariants](modules/platform/seed-invariants.md) · [Network settings](modules/platform/settings.md) · [Journal](modules/platform/journal.md)
- **Identity:** [Overview](modules/identity/README.md) · [Sign-in and sessions](modules/identity/sessions.md) · [Roles, permissions and locations](modules/identity/roles.md) · [Journal](modules/identity/journal.md)
- **Admin UI:** [Overview](modules/admin-ui/README.md) · [Sign in and out](modules/admin-ui/guides/sign-in.md) · [Read the documentation](modules/admin-ui/guides/docs.md) · [Correct a document](modules/admin-ui/guides/edit-docs.md) · [Manage staff](modules/admin-ui/guides/staff.md) · [Manage products](modules/catalog/guides/products.md) · [Manage categories](modules/catalog/guides/categories.md) · [Manage options](modules/catalog/guides/options.md) · [Set up bouquets](modules/catalog/guides/bouquets.md) · [Set prices](modules/catalog/guides/prices.md) · [Manage product photos](modules/catalog/guides/photos.md) · [Manage locations](modules/locations/guides/locations.md) · [Set up delivery zones](modules/fulfillment/guides/delivery-zones.md) · [Set up delivery slots](modules/fulfillment/guides/delivery-slots.md) · [See the stock](modules/inventory/guides/stock.md) · [Manage suppliers](modules/procurement/guides/suppliers.md) · [Receive goods](modules/procurement/guides/goods-receipts.md) · [Move goods between locations](modules/inventory/guides/transfers.md) · [Count the stock](modules/inventory/guides/counts.md) · [Write off goods](modules/inventory/guides/write-offs.md) · [Process a return](modules/orders/guides/returns.md) · [Refund a customer](modules/payments/guides/refunds.md) · [Assemble bouquets](modules/inventory/guides/assemblies.md) · [Set up the shop for the first time](modules/platform/guides/owner-first-setup.md) · [Set the network settings](modules/platform/guides/owner-settings.md) · [Watch the server](modules/platform/guides/monitoring.md) · [Sell at the counter](modules/pos/guides/quick-sale.md) · [Cash shifts guide](modules/pos/guides/cash-shifts.md) · [Hand over a pickup order](modules/pos/guides/pickup-handover.md) · [Work the order queue](modules/pos/guides/order-queue.md) · [Fiscal documents](modules/fiscal/guides/fiscal-documents.md) · [Journal](modules/admin-ui/journal.md)
- **Catalog:** [Overview](modules/catalog/README.md) · [Products and variants](modules/catalog/products.md) · [Option types](modules/catalog/options.md) · [Bouquet composition](modules/catalog/composition.md) · [Prices](modules/catalog/prices.md) · [Product photos](modules/catalog/media.md) · [Taxonomies](modules/catalog/taxonomies.md) · [Journal](modules/catalog/journal.md)
- **Customers:** [Overview](modules/customers/README.md) · [Find a customer](modules/customers/guides/customers-screen.md) · [Journal](modules/customers/journal.md)
- **Content:** [Pages of blocks](modules/content/README.md) · [Write and publish pages of the site](modules/content/guides/pages.md) · [Write articles of the blog](modules/content/guides/articles.md) · [Write news](modules/content/guides/news.md) · [Keep the holiday calendar](modules/content/guides/holidays.md)
- **Storefront:** [Catalog, cart and checkout pages](modules/storefront/README.md) · [Design](modules/storefront/design.md) · [Journal](modules/storefront/journal.md)
- **Locations:** [Overview](modules/locations/README.md) · [Stores and warehouses](modules/locations/locations.md) · [Journal](modules/locations/journal.md)
- **Inventory:** [Overview](modules/inventory/README.md) · [Stock ledger](modules/inventory/ledger.md) · [Stock batches](modules/inventory/batches.md) · [Write-offs](modules/inventory/write-offs.md) · [Assemblies](modules/inventory/assemblies.md) · [Transfers](modules/inventory/transfers.md) · [Stock counts](modules/inventory/counts.md) · [Availability](modules/inventory/availability.md) · [Reservations](modules/inventory/reservations.md) · [Journal](modules/inventory/journal.md)
- **Pricing:** [Overview](modules/pricing/README.md) · [Price calculator](modules/pricing/calculator.md) · [Promotions and coupon codes](modules/pricing/promotions.md) · [Manage promotions and coupon codes](modules/pricing/guides/promotions.md) · [Journal](modules/pricing/journal.md)
- **Cart:** [Overview](modules/cart/README.md) · [Cart](modules/cart/cart.md) · [Journal](modules/cart/journal.md)
- **Orders:** [Overview](modules/orders/README.md) · [Orders](modules/orders/orders.md) · [States and transitions](modules/orders/order-states.md) · [Returns](modules/orders/returns.md) · [Find and follow an order](modules/orders/guides/orders-screen.md) · [Process a return](modules/orders/guides/returns.md) · [Journal](modules/orders/journal.md)
- **POS:** [Overview](modules/pos/README.md) · [Quick sale](modules/pos/quick-sale.md) · [Discounts, fees and promo codes](modules/pos/discounts.md) · [Cash shifts](modules/pos/cash-shifts.md) · [Pickup handover](modules/pos/pickup-handover.md) · [Order feed](modules/pos/order-feed.md) · [Sell at the counter](modules/pos/guides/quick-sale.md) · [Cash shifts guide](modules/pos/guides/cash-shifts.md) · [Hand over a pickup order](modules/pos/guides/pickup-handover.md) · [Work the order queue](modules/pos/guides/order-queue.md) · [Journal](modules/pos/journal.md)
- **Payments:** [Overview](modules/payments/README.md) · [Payments](modules/payments/payments.md) · [Refunds](modules/payments/refunds.md) · [Refund a customer](modules/payments/guides/refunds.md) · [Journal](modules/payments/journal.md)
- **Fiscal:** [Overview](modules/fiscal/README.md) · [Fiscal documents](modules/fiscal/guides/fiscal-documents.md) · [Connect Checkbox](modules/fiscal/guides/connecting-checkbox.md) · [Journal](modules/fiscal/journal.md)
- **Notifications:** [Overview](modules/notifications/README.md) · [Check email delivery](modules/notifications/guides/owner.md) · [Journal](modules/notifications/journal.md)
- **Fulfillment:** [Overview](modules/fulfillment/README.md) · [Shipments](modules/fulfillment/shipments.md) · [Delivery zones and rates](modules/fulfillment/delivery-zones.md) · [Delivery time slots](modules/fulfillment/delivery-slots.md) · [Journal](modules/fulfillment/journal.md)
- **Procurement:** [Overview](modules/procurement/README.md) · [Suppliers](modules/procurement/suppliers.md) · [Goods receipts](modules/procurement/goods-receipts.md) · [Journal](modules/procurement/journal.md)
- **Analytics:** [Overview](modules/analytics/README.md) · [Owner dashboard](modules/analytics/guides/owner-dashboard.md) · [Journal](modules/analytics/journal.md)
- **Apps:** [API and worker](apps/api.md) · [Web](apps/web.md) · [Admin](apps/admin.md)
- **Process:** [Workflow](process/workflow.md) · [CI](process/ci.md) · [Subagents](process/agents.md) · [Subagent log](process/agents-log.md) · [Journal](process/journal.md)

## Frontmatter

Every document (except templates) starts with:

```yaml
---
title: Transactional outbox # shown in the admin and in search
module: platform # module folder name, or apps / process / docs
kind: reference # see the table below
audience: [developer] # roles the document is meant for
---
```

| `kind`      | Content                                                              | Kept current?                         |
| ----------- | -------------------------------------------------------------------- | ------------------------------------- |
| `overview`  | What a module is for, its pieces and how they fit; links to the rest | Yes                                   |
| `reference` | How one piece works and how to use it                                | Yes, with every code change           |
| `guide`     | Steps for one task of one role, with examples                        | Yes, with every screen change         |
| `journal`   | Problems: symptom, cause, fix, lesson                                | Append only — entries stay as written |
| `process`   | How the team works                                                   | Yes                                   |

`audience` values: `developer`, `owner`, `admin`, `florist`, `courier`, `customer` (staff roles from [Roles](modules/identity/roles.md) plus `developer` for technical documents). In the admin, the `owner` sees every document; any other role (`admin`, `florist`, `courier`) sees only documents that list it, so a document for administrators lists `admin` explicitly. `developer` documents are shown to the owner only. Invalid frontmatter (missing field, unknown `kind` or `audience` value) fails `pnpm docs:check`, the admin's unit tests and its build.

> The repository is public. `audience` decides what is **shown** to whom, not what is secret. Never put secrets, credentials of real systems or personal data in `docs/`.

## Journal entries

A journal is the memory of the project: it answers "why is this line here?" and stops the same mistake from happening twice. Add an entry whenever a non-obvious problem is solved — a crash, a wrong assumption, a tool that behaved unexpectedly, a dead end. Newest entry first:

```markdown
### Idle PostgreSQL connection crashed the API

- **When:** 2026-11-15 · PLT-03 (#25)
- **Symptom:** what was observed
- **Cause:** why it happened
- **Fix:** what changed, with a file link
- **Lesson:** the rule that prevents it next time
```

When a lesson becomes a rule for all code, also add it to the rules in [CLAUDE.md](../CLAUDE.md).

## When to write what

| Change in a pull request                     | Documentation in the same pull request                             |
| -------------------------------------------- | ------------------------------------------------------------------ |
| New module                                   | `modules/<module>/README.md` and `journal.md`                      |
| New or changed behaviour, API, config, table | Update the module's reference                                      |
| New screen or procedure for staff            | `guides/<task>.md` for each role that performs it                  |
| Non-obvious problem solved                   | Journal entry                                                      |
| New environment variable                     | [Configuration](modules/platform/configuration.md)                 |
| New command or process                       | [CLAUDE.md](../CLAUDE.md) and the related reference                |
| An architecture decision changes             | A new [ADR](decisions/README.md); the old one becomes `superseded` |

## Style

- English, short sentences, present tense.
- Lead with what the reader needs to do; explain why right after.
- Link to code with relative paths instead of copying large code blocks; a short usage example is fine.
- Mermaid for diagrams.
- Guides are written for the role, not for developers: no code, no internal names, every step is one action.
