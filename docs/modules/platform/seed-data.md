---
title: Seed data and invariants
module: platform
kind: reference
audience: [developer]
---

# Seed data and invariants

A development tool that fills an empty database with a whole network and a simulated history, and a checker that proves the data is consistent. Code: [`apps/api/src/seed/`](../../../apps/api/src/seed/). Roadmap: PLT-08 ([#30](https://github.com/DevAgassi/flower-network/issues/30)).

Why: screens, reports and imports need realistic data, and the invariants catch bugs that single-feature tests miss (stock that no longer equals its ledger, a document dated before it was created).

## Commands

```bash
pnpm db:seed --profile tiny|demo|volume [--seed N] [--days N] [--reset] [--database <name>]
pnpm db:verify [--database <name>]
```

| Option       | Meaning                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------ |
| `--profile`  | Size of the network, default `demo`                                                        |
| `--seed`     | Integer for the random generator, default 42; the same seed gives the same data            |
| `--days`     | Days of history ending yesterday; overrides the profile                                    |
| `--reset`    | Empties the business tables first (see [Guards](#guards))                                  |
| `--database` | Seeds a separate database on the same server (see [Separate database](#separate-database)) |

## Profiles

| Profile  | Warehouses | Stores | Suppliers | Staff per store / couriers | Days | Catalog (flowers, greenery, packaging, gifts, plants, bouquets) | Time                               |
| -------- | ---------- | ------ | --------- | -------------------------- | ---- | --------------------------------------------------------------- | ---------------------------------- |
| `tiny`   | 1          | 2      | 3         | 1 florist / 1              | 14   | 6, 2, 2, 2, 1, 3                                                | about 50 s                         |
| `demo`   | 1          | 5      | 6         | 2 florists / 2             | 90   | 40, 8, 8, 10, 8, 16                                             | about 6 min (about 4700 documents) |
| `volume` | 3          | 40     | 20        | 2 florists / 10            | 365  | 360, 30, 30, 50, 50, 80                                         | about 2.5 h (estimate, see below)  |

`volume` takes much longer than `demo` and writes a lot of data: seed it into its own database (`--database flower_volume`), not into the one you develop in. A measured run with `--days 14` took about 7.5 min: 1.5 min of master data (600 products, 3552 variants, 2715 stockable, 240 kits; each store carries 250–400 variants) and about 130 documents a day at about 5 documents/s, with about 60,000 stock batches. A full year extrapolates to about 47,000 documents and 2.5 h. The progress line prints documents/s and an ETA every 10 days. Try `--days 30` first. Sizes come from [`profiles.ts`](../../../apps/api/src/seed/profiles.ts) and [`catalog-data.ts`](../../../apps/api/src/seed/catalog-data.ts).

## What is generated

- **Network:** warehouses and stores. Every store gets three delivery zones (`DELIVERY_ZONES` in `network-data.ts`): 3 km for 80.00, 7 km for 150.00 with a minimum order of 500.00, 12 km for 250.00 with a minimum of 1000.00 (in the network currency). Every store also gets a delivery schedule (`DELIVERY_SCHEDULE`): Monday to Saturday five windows 10-12, 12-14, 14-16, 16-18, 18-20 with capacity 4; Sunday 11-14 and 14-17 with capacity 3.
- **Settings:** the single `settings` row is written with UAH, UA, Europe/Kyiv and `configured_at` set. `--reset` keeps the table. The simulation clock uses the settings time zone.
- **Staff:** an admin, florists per store and couriers, all with one random password printed once at the end of the run (`admin@seed.flower.test`, `florist.<n>@…`, `courier.<n>@…`).
- **Customers:** storefront accounts `customer.<n>@seed.flower.test` (`tiny` 3, `demo` 10, `volume` 100; every third has no name or phone). They sign in with a code read from the mail catcher. They have no orders: counter sales are anonymous and the seed places no online orders. `--reset` truncates them (only `users` is kept).
- **Suppliers, taxonomies and option types.**
- **Catalog:** products with variants and bouquets; kits are `stocked` or `made_to_order`. A small share of products stays draft.
- **Photos:** in `tiny` and `demo` every product gets one placeholder photo, an 800 × 800 solid-colour JPEG whose colour comes from the product slug (no randomness), uploaded through `ProductMediaService.upload` like a staff upload (re-encoded, stored in S3, so the object storage must be running). `volume` gets none. `--reset` first deletes the objects of every `product_media` row, then truncates the tables. See [Product photos](../catalog/media.md#seed).
- **Prices:** every sellable variant gets a selling price: the purchase cost times 1.8-2.5, rounded up to whole currency units (multiples of 100 minor units); a kit costs 1.15-1.4 times the sum of its components' prices. About 3% of variants stay unpriced. Prices come from their own fork of the random generator, so they shift no other data. Masters of products with variants have no price (they are not sold).
- **Promotions** (`master-promotions.ts`): `SPRING10` (10% off the order), `ROSES` (20 off per stem on the taxon `flowers.roses`), `FREEDELIVERY` (free delivery from 1500 of goods), `LOYAL-0001` to `LOYAL-0005` (300 off the order, single use each, promotion limit 5), `PAUSED` (inactive) and `WINTER20` (expired). Amounts are in major units of the network currency.
- **Translations:** `demo` and `volume` add `en` translations when `en` is in `LOCALES`: taxonomies, taxons, option types, option values (sizes S/M/L are skipped, they read the same), location names (addresses stay untranslated to show the per-field fallback) and the name of every other product (the rest shows the fallback). The `demo` seed gives 45 product, 2 taxonomy, 20 taxon, 3 option type, 19 option value and 6 location translations. `tiny` adds none. English names come from [`translations-en.ts`](../../../apps/api/src/seed/translations-en.ts) (readable slug plus a few overrides) and `ProductDraft.nameEn`. See [Localization](localization.md#content-translations).
- **History**, played day by day in chronological order:
  - goods receipts at warehouses, up to the [stock targets](#stock-targets): flowers and greenery on Monday, Wednesday and Friday, packaging, gifts and plants every 14 days;
  - transfers to stores (Monday to Saturday) up to their targets, including transfers that arrive short (a loss) and transfers still in transit;
  - write-offs for wilted and damaged goods; an assembled bouquet wilts at the shortest shelf life of its components;
  - [bouquet assemblies](../inventory/assemblies.md) at 15:00 network time (Kyiv by default), after the day's receipts and transfers: every day a florist of each store tops each of the store's bouquet types up to its target, as far as the shelf holds the components (planned from the stock in the database, shared components counted once). One document per store and day, only when something is missing. The bouquets stay on the shelf until the counter sells them;
  - [counter sales](../pos/quick-sale.md) at stores between 15:30 and 19:30 network time, after the day's assemblies and before the 20:00 write-offs (the ledger of a stock key must stay in time order): each store makes `salesPerStoreDay` sales (`tiny` 15-25, `demo` 5-9, `volume` 3-6 a day), each a ticket of 1-3 distinct variants (about 1 sale in 8 also carries a [custom bouquet](../pos/quick-sale.md#custom-bouquet): 1-3 flower variants of 3-11 stems and, when in stock, one packaging item; `planBouquet` in [`sales.ts`](../../../apps/api/src/seed/simulation/sales.ts)) from the store's shelf (mostly plain variants weighted by popularity; each line is a stocked bouquet with 15% chance while one is on the shelf), paid with cash or by card about 60/40. A sale goes through `PosSales.sell` as a florist of the store (the same code as `POST /pos/sales`: order of channel `pos`, counter payment, `sell`, FIFO costs, `state_changes`); the seed picks only what the counter sells (storefront-visible variants with a price) and passes the computed total as `expectedTotal`. The quantity of a line follows how the goods are bought (`QUANTITY_TABLES` in `sales.ts`), capped by what the shelf holds: flowers by the stem in bunches of 1, 3, 5, 7, 9, 11 or 15 (small bunches most often), greenery 1-3, packaging, gifts and plants 1-2, a bouquet 1 (80%) or 2. A sale that ends early (the shelf is empty) is simply not made;
  - [cash shifts](../pos/cash-shifts.md) at every store, every day: opened at 08:30 with the last counted cash (the first day with a float of 100000 minor units), closed at 20:00. The sales above fall inside it. At 19:50 a `cash_out` "Collection" takes the cash above the float; at close the count equals the expected cash, except about one shift in twenty, short by 100 to 5000 minor units with a note. The opener and the closer are different florists when the store has two. All shifts and operations are backdated like the sales ([`shifts.ts`](../../../apps/api/src/seed/simulation/shifts.ts), draws from `random.fork('day<i>:shifts:<storeIndex>')`). The sales go through `PosSales`, so each payment gets its operation;
  - weekly counts at stores and monthly counts at warehouses;
  - some drafts and cancelled documents.

## Stock targets

Receipts and transfers refill each location to a target level. The targets come from a demand model ([`demand.ts`](../../../apps/api/src/seed/simulation/demand.ts), [`targets.ts`](../../../apps/api/src/seed/simulation/targets.ts)) built from the planners' own constants, so changing a sale parameter moves the stock with it.

- **Bouquet types per store.** A store assembles as many stocked kit types as it sells bouquets in about two days (`KIT_TYPES_DAYS`; 5 of 18 in `demo`). The types are consecutive kits of one shuffled ring, so the stores together cover every kit the counter sells. A kit without a price or not visible on the storefront is never assembled. Each type has a bouquet target of `max(1, ceil(daily bouquet demand × 1.5))`.
- **Carried variants.** A store carries the components of its kits plus a popularity-weighted pick of the variants the counter sells, up to `storeAssortment`. A perishable pick that would not sell one piece within its shelf life is dropped (repeated until stable, because dropping one raises the others' share), so a store may carry fewer than `storeAssortment.min`. Variants that are neither sold nor components are never carried.
- **Expected demand** of a variant per store and day: its share of the counter's plain lines (tickets × lines per ticket × the share of plain lines × its popularity share) times the mean quantity of a line, where the line is capped by the store's level (a level of 2 cannot sell a bunch of 7; solved as a fixed point). A component adds its recipe quantity times the daily demand of each of the store's kits that use it.
- **Store level:** perishable `max(1, ceil(demand × 2.5))` (transfers run Monday to Saturday, so Saturday's delivery covers Sunday, plus a margin); packaging, gifts and plants 2-8 by popularity. A component is kept at least at the sum of its recipe quantities times the bouquet target over the store's kits, so every type can be assembled at once.
- **Warehouse level:** 1.5 times the sum of its stores' levels; for packaging, gifts and plants plus the stores' demand over the 14 days until their next delivery.

## Guards

- `NODE_ENV=production` is refused.
- A database that holds business data is refused unless `--reset` is given. The message names the filled tables.
- `--reset` truncates every table of the `public` schema **except `users`** (the list comes from the catalog, so new modules are included automatically), restarts identities (document numbers start from 1 again) and deletes staff whose email ends in `@seed.flower.test`. The owner and all other staff are kept. The `drizzle` and `nest_outbox` schemas are not touched. Sessions of deleted staff stay in Redis and fail authentication.

Code: [`guards.ts`](../../../apps/api/src/seed/guards.ts), [`reset.ts`](../../../apps/api/src/seed/reset.ts).

## Separate database

`--database <name>` creates the database on the configured server if it does not exist, applies the Drizzle migrations and the outbox schema (the same as `pnpm db:migrate`) and seeds it. The name must be lower case letters, digits and `_`; `postgres` and names starting with `template` are refused. `pnpm db:verify --database <name>` checks it. Code: [`target-database.ts`](../../../apps/api/src/seed/target-database.ts).

## How it works

- **Services, not SQL.** The seed starts a Nest application context and calls the same services as the API, so every rule of a module applies.
- **Inputs parsed by the contract.** Services skip the HTTP validation (duplicates, bounds), so the seed parses every input with the zod schema of the module's `<module>.contract.ts` before the call. See the [journal](journal.md).
- **The database is the simulation state.** Each day starts from the stock the database holds (read-only reads of the inventory tables). This is the one place where a tool reads other modules' tables; modules themselves never do.
- **Counter sales** are backdated by [`backdateSale`](../../../apps/api/src/seed/backdate.ts): the order (`placed_at`, `created_at`, `updated_at`), items, shipment, shipping rate, payment (`created_at`, `updated_at`, `settled_at`), `state_changes`, the closed stock reservations, and the order's `sale_pos` movements with their batches and consumptions, all found by the order id. The `SeedModule` imports `PosModule` and provides a bare Prometheus `Registry` (payments and notifications register counters on it; the seed serves no metrics).
- **Backdating.** Services stamp `now()`. After each step (one service call) [`backdateStep`](../../../apps/api/src/seed/backdate.ts) moves the document columns, the movements it wrote, and their batches and consumptions to the simulated business time. Rows are found by keys (document id, `source_type` + `source_id`, `movement_id`), never by comparing timestamps: clock skew between Node and PostgreSQL cannot leave a row behind and the cost does not grow with the ledger.
- **Not atomic.** The backdating is a separate statement after the service call. A crash in between leaves a row with the real time; rerun with `--reset`.

## Limitations

The seed has counter sales but no online orders (so no pickup handovers; PLT-21 adds online orders through checkout), so stores lose stock by counter sales, bouquet assembly, wilting and damage only. Sales are placed in the afternoon only (15:30-19:30), after the day's transfers and assemblies. A sale costs about 0.1 s, so `demo` and `volume` use few sales per store a day to keep the run time; the stock targets follow that demand instead.

Measured on `demo` (seed 42, 90 days, PLT-20): warehouses received about 49,700 pieces; stores sold about 10,200 plain pieces and 970 bouquets and used about 30,800 stems in 1,008 bouquets; about 5,200 pieces wilted (10%: 3,900 at stores, 1,300 at the warehouse). Before PLT-20, with fixed levels of 10-40 pieces per perishable variant and 200-300 variants per store, the warehouse received about 521,000 pieces and about 455,000 (87%) wilted. In `tiny` (14 days, 15-25 sales a store a day) stores wilt about 1.5% of what they receive.

The demand model is an estimate: it ignores stock-outs that move a buyer to another variant, and supplier packs (flowers by 10, greenery by 5) still leave some slow movers to wilt at the warehouse. There is no seasonality (holidays, weekdays).

## Invariants (`pnpm db:verify`)

[`invariants.ts`](../../../apps/api/src/seed/invariants.ts) holds a list of SQL queries, each selecting the rows that break a rule. The command is read-only, prints a tick or a cross per check with up to five sample rows, and exits with code 1 if any check fails.

| Name                                           | Rule                                                                                                                                                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stock_equals_ledger`                          | `physical_qty` equals the sum of the key's movements; every key with movements has a stock row                                                                                                                                        |
| `qty_after_chain`                              | each movement's `qty_after` is the previous one (id order) plus its `qty`                                                                                                                                                             |
| `batches_equal_stock`                          | open batches of a key add up to its `physical_qty`                                                                                                                                                                                    |
| `batch_remaining_equals_consumptions`          | `qty_remaining` equals `qty_received` minus the batch's consumptions                                                                                                                                                                  |
| `movements_match_batches`                      | an adding movement creates one batch of its qty; a removing one consumes exactly its qty                                                                                                                                              |
| `batch_location_matches_movement`              | a batch and its consumptions share location and variant with their movements                                                                                                                                                          |
| `movement_source_state`                        | a movement has the matching type and comes from a document that moved stock (assemblies included)                                                                                                                                     |
| `document_lines_match_movements`               | lines of posted, shipped or received documents point to a movement of their variant and qty; draft and cancelled ones to none                                                                                                         |
| `transfer_received_balances`                   | per line, `transfer_in` is `qty_sent` and `transfer_loss` is the shortfall; a shipped transfer has neither                                                                                                                            |
| `assembly_movements_match_lines`               | every `assembly_consume` / `assembly_produce` movement belongs to exactly one component / item row of a posted assembly, and every such row has its movement (variant, quantity, location); drafts and cancelled assemblies have none |
| `assembly_costs_add_up`                        | a posted assembly costs the sum of its items, an item the sum of its components; the produced batch unit cost is the item cost per bouquet rounded half up                                                                            |
| `assembled_variants_are_stocked_kits`          | assembly lines name kit variants                                                                                                                                                                                                      |
| `kits_not_nested`                              | a kit component is not itself a kit                                                                                                                                                                                                   |
| `components_only_on_kits`                      | only kit variants have components                                                                                                                                                                                                     |
| `made_to_order_has_no_stock`                   | made-to-order variants have no movements                                                                                                                                                                                              |
| `prices_only_on_sellable`                      | no price on the live master of a live product that has live non-master variants                                                                                                                                                       |
| `media_variant_of_product`                     | a photo bound to a variant is bound to a variant of its own product                                                                                                                                                                   |
| `media_positions`                              | photo positions are not negative                                                                                                                                                                                                      |
| `media_storage_key_format`                     | a photo object key is `media/products/<product_id>/<file>`                                                                                                                                                                            |
| `translations_not_empty`                       | a translation row has at least one field and no blank one (repeats the CHECK constraints, catches a dropped one)                                                                                                                      |
| `orders_have_their_shipment`                   | every order has its one shipment at the order's store, and `orders.shipment_state` equals the shipment state                                                                                                                          |
| `order_state_matches_shipment`                 | the order state fits the shipment method and state (allowed triples of order state, method and shipment state)                                                                                                                        |
| `shipments_have_their_selected_rate`           | every shipment has exactly one selected rate, of its own method                                                                                                                                                                       |
| `order_shipping_matches_rate`                  | `orders.shipment_total` equals the selected rate's cost and the sum of the order's `shipping` adjustments; shipment-level adjustments belong to the order's own shipment                                                              |
| `delivery_slots_booked_matches_shipments`      | `delivery_slots.booked` equals the number of non-cancelled shipments holding the slot                                                                                                                                                 |
| `shipment_slot_matches_slot_row`               | a shipment's `slot_start` / `slot_end` and store equal its slot row's                                                                                                                                                                 |
| `reserved_qty_matches_reservations`            | `location_stocks.reserved_qty` equals the sum of the active reservations of its key                                                                                                                                                   |
| `no_active_reservation_of_closed_order`        | no active reservation belongs to an order that is completed, cancelled, expired or already with the courier                                                                                                                           |
| `order_payment_total_matches_payments`         | `orders.payment_total` equals the sum of the order's completed payments                                                                                                                                                               |
| `online_orders_past_placed_are_paid`           | an online order that is not `placed`, `cancelled` or `pickup_expired` has `payment_state = paid`                                                                                                                                      |
| `pos_orders_are_completed_sales`               | a `pos` order is `completed` and `paid` in full by a `pos` payment, has its sale key and no contact (POS-01)                                                                                                                          |
| `sale_movements_match_order_channel`           | a `sale_pos` movement comes from a `pos` order and a `sale_online` one from an `online` order (POS-01)                                                                                                                                |
| `custom_bouquet_lines_match_components`        | a `custom_bouquet` line has at least one component and `unit_price` equal to the sum of component `unit_price x qty`; a `variant` line has none (POS-04)                                                                              |
| `custom_bouquets_only_at_pos`                  | `custom_bouquet` lines belong to `pos` orders only (POS-04)                                                                                                                                                                           |
| `custom_bouquet_movements_match_components`    | a sold bouquet line consumed its components x line qty per variant, and the `sale_pos` movements of its order equal the consumed reservations (POS-04)                                                                                |
| `pos_payments_have_cash_operation`             | every counter payment has exactly one `payment` operation of its amount and method in a shift of the order's store, and every payment operation has such a payment (POS-02)                                                           |
| `cash_operations_inside_shift`                 | a cash operation lies between the open and the close of its shift (POS-02)                                                                                                                                                            |
| `closed_shift_expected_cash_adds_up`           | a closed shift's `expected_cash` is opening cash + cash payments + cash in - cash out (POS-02)                                                                                                                                        |
| `shift_expected_cash_never_negative`           | the running expected cash of a shift never goes below zero (POS-02)                                                                                                                                                                   |
| `completed_orders_are_paid`                    | a `completed` order has `payment_state = paid` and `payment_total >= total` (POS-05)                                                                                                                                                  |
| `counter_payments_on_in_store_orders`          | a `pos_cash` / `pos_card` payment belongs to an `in_store` order, a counter sale or an in-store pickup (POS-05)                                                                                                                       |
| `online_orders_have_contact`                   | an `online` order has the name and phone of its buyer (POS-01)                                                                                                                                                                        |
| `payment_deadline_only_while_awaiting_payment` | `orders.payment_expires_at` is set exactly for online orders whose payment is `pending` or `failed`                                                                                                                                   |
| `order_payment_method_fits_shipment`           | a courier order is paid online, and an `in_store` order has no `online_card` payment                                                                                                                                                  |
| `order_totals_match_rows`                      | order totals equal the sums of the order items and adjustments, and an item's `adjustment_total` equals the sum of its own adjustments (ORD-06)                                                                                       |
| `active_redemption_has_promotion_adjustment`   | every redemption not released has an order with a `promotion` adjustment whose `source_id` is its promotion                                                                                                                           |
| `promotion_adjustments_have_one_redemption`    | an order with `promotion` adjustments has exactly one redemption of that promotion                                                                                                                                                    |
| `redemption_released_with_order`               | a redemption is released exactly when its order is cancelled or expired                                                                                                                                                               |
| `state_changes_match_current`                  | every order (`state`, `payment_state`), payment and shipment has history, and its latest `next_state` equals the current column                                                                                                       |
| `state_changes_chain_continuous`               | the first row of each entity and field has `previous_state` null; every next row's `previous_state` equals the prior `next_state`                                                                                                     |
| `settings_single_row`                          | exactly one `settings` row exists                                                                                                                                                                                                     |
| `settings_valid`                               | the currency and country are well-formed and the time zone is known to PostgreSQL                                                                                                                                                     |
| `no_future_timestamps`                         | documents, movements and batches are not dated in the future                                                                                                                                                                          |
| `ledger_times_match_documents`                 | a movement is stamped at the step of its document (assemblies: posted); its batch and consumptions at the movement time                                                                                                               |
| `ledger_time_follows_order`                    | within a stock key, movement time does not go backwards in id order                                                                                                                                                                   |
| `document_times_ordered`                       | document steps happen in order: created, counted, posted or shipped, received, closed                                                                                                                                                 |

The time checks tolerate 60 seconds of clock skew: PostgreSQL's `now()` and Node's clock differ by milliseconds and concurrent transactions may commit out of start order, while a forgotten backdating step is off by hours or days.

## Extension rule

Every feature that adds data extends the seed and the checker in the same pull request:

1. Add the data to the seed: master data in [`master-data.ts`](../../../apps/api/src/seed/master-data.ts), or a simulated document type in `simulation/` with a `backdateStep` after each step.
2. Add its invariants to `INVARIANTS`.
3. Add a negative case to [`seed.e2e-spec.ts`](../../../apps/api/test/seed.e2e-spec.ts): corrupt the data in a transaction and check that the invariant names it.
