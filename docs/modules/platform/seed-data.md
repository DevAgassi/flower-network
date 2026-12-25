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
pnpm db:seed:content [--database <name>]   # only the demo pages, articles and news
pnpm db:verify [--database <name>]
```

| Option       | Meaning                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------ |
| `--profile`  | Size of the network, default `demo`                                                        |
| `--seed`     | Integer for the random generator, default 42; the same seed gives the same data            |
| `--days`     | Days of history ending yesterday; overrides the profile                                    |
| `--reset`    | Empties the business tables first (see [Guards](#guards))                                  |
| `--database` | Seeds a separate database on the same server (see [Separate database](#separate-database)) |

### Demo content in a database in use

`pnpm db:seed:content` ([`demo-content.ts`](../../../apps/api/src/seed/demo-content.ts)) adds the demo pages, articles, news, rubrics and tags to a database that already has the seeded catalog, for example one filled before these features existed.

- It adds what is missing, by address, and changes or deletes nothing: a page that staff edited stays as it is, a second run adds nothing, a deleted demo page comes back.
- The API may keep running: the command builds into `.seed-build`, not `dist`, and writes no orders or stock.
- The author is the first active owner of the network (else an administrator), not a seeded or test account.
- The base texts are in the main language of the network (Ukrainian or English), the other one is the translation.
- Covers are copies of real product photos of the network; a placeholder only when there are none.
- The holiday calendar is not touched. Production is refused.
- A run stopped halfway can leave one unfinished draft, which the next run skips: delete the draft and run the command again.

The demo content is part of the development database: a cleanup of test data leaves it alone. `db:seed --reset` empties the content tables and writes it again; pages staff wrote themselves are lost then.

## Profiles

| Profile  | Warehouses | Stores | Suppliers | Staff per store / couriers | Days | Catalog (flowers, greenery, packaging, gifts, plants, bouquets) | Time                               |
| -------- | ---------- | ------ | --------- | -------------------------- | ---- | --------------------------------------------------------------- | ---------------------------------- |
| `tiny`   | 1          | 2      | 3         | 1 florist / 1              | 14   | 6, 2, 2, 2, 1, 3                                                | about 50 s                         |
| `demo`   | 1          | 5      | 6         | 2 florists / 2             | 90   | 40, 8, 8, 10, 8, 16                                             | about 6 min (about 4700 documents) |
| `volume` | 3          | 40     | 20        | 2 florists / 10            | 365  | 360, 30, 30, 50, 50, 80                                         | about 2.5 h (estimate, see below)  |

`volume` takes much longer than `demo` and writes a lot of data: seed it into its own database (`--database flower_volume`), not into the one you develop in. A measured run with `--days 14` took about 7.5 min: 1.5 min of master data (600 products, 3552 variants, 2715 stockable, 240 kits; each store carries 250–400 variants) and about 130 documents a day at about 5 documents/s, with about 60,000 stock batches. A full year extrapolates to about 47,000 documents and 2.5 h. The progress line prints documents/s and an ETA every 10 days. Try `--days 30` first. Sizes come from [`profiles.ts`](../../../apps/api/src/seed/profiles.ts) and [`catalog-data.ts`](../../../apps/api/src/seed/catalog-data.ts).

## What is generated

- **Network:** warehouses and stores. Every store gets three delivery zones (`DELIVERY_ZONES` in `network-data.ts`): 3 km for 80.00, 7 km for 150.00 with a minimum order of 500.00, 12 km for 250.00 with a minimum of 1000.00 (in the network currency). Every store also gets a delivery schedule (`DELIVERY_SCHEDULE`): Monday to Saturday five windows 10-12, 12-14, 14-16, 16-18, 18-20 with capacity 4; Sunday 11-14 and 14-17 with capacity 3.
- **Settings:** the single `settings` row is written with UAH, UA, Europe/Kyiv, `configured_at` and the default language `uk`, the language of the base names and texts (none when `uk` is not in `LOCALES`). `--reset` keeps the table. The simulation clock uses the settings time zone.
- **Staff:** an admin, florists per store and couriers, all with one random password printed once at the end of the run (`admin@seed.flower.test`, `florist.<n>@…`, `courier.<n>@…`).
- **Customers:** storefront accounts `customer.<n>@seed.flower.test` (`tiny` 3, `demo` 10, `volume` 100; every third has no name or phone; every third, `customer.2` first, signs in by phone and has no email, IAM-05; every sixth, `customer.1` first, signs in by either, IAM-09). Those with a profile have an address book (IAM-06, [`master-address-books.ts`](../../../apps/api/src/seed/master-address-books.ts)): 1-2 addresses within 3 km of a store and 0-2 recipients. They sign in with a link read from the mail catcher. About 40% of the online orders of the history belong to them (counter sales stay anonymous); a customer without a profile still gets a generated name and phone on the order. These orders come from the [cart of the account](../cart/cart.md#account-cart). After the history every other customer, `customer.1` first, gets an open cart of 1-3 lines ([`account-carts.ts`](../../../apps/api/src/seed/account-carts.ts), IAM-07). `--reset` truncates them (only `users` is kept).
- **Suppliers, taxonomies and option types.**
- **Catalog:** products with variants and bouquets; kits are `stocked` or `made_to_order`. A small share of products stays draft.
- **Photos:** in `tiny` and `demo` every product gets one placeholder photo, an 800 × 800 solid-colour JPEG whose colour comes from the product slug (no randomness), uploaded through `ProductMediaService.upload` like a staff upload (re-encoded, stored in S3, so the object storage must be running). Top-level categories and occasions get a placeholder photo in the same way, and occasions a short text (`OCCASION_TEXTS`). `volume` gets no photos. `--reset` first deletes the objects of every `product_media`, `taxon_photos` and `content_media` row, then truncates the tables. See [Product photos](../catalog/media.md#seed).
- **Prices:** every sellable variant gets a selling price: the purchase cost times 1.8-2.5, rounded up to whole currency units (multiples of 100 minor units); a kit costs 1.15-1.4 times the sum of its components' prices. About 3% of variants stay unpriced. Prices come from their own fork of the random generator, so they shift no other data. Masters of products with variants have no price (they are not sold).
- **Promotions** (`master-promotions.ts`): `SPRING10` (10% off the order), `ROSES` (20 off per stem on the taxon `flowers.roses`), `FREEDELIVERY` (free delivery from 1500 of goods), `LOYAL-0001` to `LOYAL-0005` (300 off the order, single use each, promotion limit 5), `PAUSED` (inactive) and `WINTER20` (expired). Amounts are in major units of the network currency.
- **Content pages** ([`master-content.ts`](../../../apps/api/src/seed/master-content.ts), CNT-01): `flower-guide` with every kind of block and a photo, `wrapping`, `winter-flowers` scheduled 30 days ahead, the unfinished draft `wedding-flowers`, and `delivery`, `returns`, `contacts` made from the templates and linked in the footer. [`master-articles.ts`](../../../apps/api/src/seed/master-articles.ts) (CNT-04) adds rubrics, tags and articles linked with seeded categories and products, [`master-holidays.ts`](../../../apps/api/src/seed/master-holidays.ts) (CNT-05) the holiday calendar, [`master-news.ts`](../../../apps/api/src/seed/master-news.ts) (CNT-06) three news ([Content](../content/README.md#seed-and-checks)).
- **Translations:** `demo` and `volume` add `en` translations when `en` is in `LOCALES`: taxonomies, taxons, option types, option values (sizes S/M/L are skipped, they read the same), location names (addresses stay untranslated to show the per-field fallback) the name of every other product (the rest shows the fallback) and one of the content pages. The `demo` seed gives 45 product, 2 taxonomy, 20 taxon, 3 option type, 19 option value and 6 location translations. `tiny` adds none. English names come from [`translations-en.ts`](../../../apps/api/src/seed/translations-en.ts) (readable slug plus a few overrides) and `ProductDraft.nameEn`. See [Localization](localization.md#content-translations).
- **History**, played day by day in chronological order:
  - goods receipts at warehouses, up to the [stock targets](#stock-targets): flowers and greenery on Monday, Wednesday and Friday, packaging, gifts and plants every 14 days;
  - transfers to stores (Monday to Saturday) up to their targets, including transfers that arrive short (a loss) and transfers still in transit;
  - write-offs for wilted and damaged goods; an assembled bouquet wilts at the shortest shelf life of its components;
  - [bouquet assemblies](../inventory/assemblies.md) at 15:00 network time (Kyiv by default), after the day's receipts and transfers: every day a florist of each store tops each of the store's bouquet types up to its target, as far as the shelf holds the components (planned from the stock in the database, shared components counted once). One document per store and day, only when something is missing. The bouquets stay on the shelf until the counter sells them;
  - [counter sales](../pos/quick-sale.md) at stores between 15:30 and 19:30 network time, after the day's assemblies and before the 20:00 write-offs (the ledger of a stock key must stay in time order): each store makes `salesPerStoreDay` sales (`tiny` 15-25, `demo` 5-9, `volume` 3-6 a day), each a ticket of 1-3 distinct variants (about 1 sale in 8 also carries a [custom bouquet](../pos/quick-sale.md#custom-bouquet): 1-3 flower variants of 3-11 stems and, when in stock, one packaging item; `planBouquet` in [`sales.ts`](../../../apps/api/src/seed/simulation/sales.ts)) from the store's shelf (mostly plain variants weighted by popularity; each line is a stocked bouquet with 15% chance while one is on the shelf), paid with cash or by card about 60/40. A sale goes through `PosSales.sell` as a florist of the store (the same code as `POST /pos/sales`: order of channel `pos`, counter payment, `sell`, FIFO costs, `state_changes`); the seed picks only what the counter sells (storefront-visible variants with a price) and passes the computed total as `expectedTotal`. Prices are changed as at a real counter (`planPriceChange`, POS-06): four custom bouquets in five carry a florist fee, and every sixth sale has a line at half price, a 5% discount, the code `SPRING10` or 20% off with a note, in turn; above the limit the sale carries an approval of the administrator. The quantity of a line follows how the goods are bought (`QUANTITY_TABLES` in `sales.ts`), capped by what the shelf holds: flowers by the stem in bunches of 1, 3, 5, 7, 9, 11 or 15 (small bunches most often), greenery 1-3, packaging, gifts and plants 1-2, a bouquet 1 (80%) or 2. A sale that ends early (the shelf is empty) is simply not made;
  - [cash shifts](../pos/cash-shifts.md) at every store, every day (the seed sets the network's `cashRoundingStep` to 50, so each shift copies it and cash sales and refunds carry their rounding; [`sales.ts`](../../../apps/api/src/seed/simulation/sales.ts)): opened at 08:30 with the last counted cash (the first day with a float of 100000 minor units), closed at 20:00. The sales above fall inside it. At 19:50 a `cash_out` "Collection" takes the cash above the float; at close the count equals the expected cash, except about one shift in twenty, short by 100 to 5000 minor units with a note. The opener and the closer are different florists when the store has two. All shifts and operations are backdated like the sales ([`shifts.ts`](../../../apps/api/src/seed/simulation/shifts.ts), draws from `random.fork('day<i>:shifts:<storeIndex>')`). The sales go through `PosSales`, so each payment gets its operation;
  - [online orders](#online-orders) through cart, checkout, payment and the staff transitions: placed 11:00-14:30, prepared at 15:05-15:25, handed over or delivered in the afternoon;
  - [returns](#returns) at 20:10 network time, after the write-offs and before the counts, and failed courier deliveries inside the online orders;
  - [refunds](#refunds) of online returns at 20:12 and of counter returns at 19:40 inside the shift;
  - the online fiscal shift at 23:59 network time ([`online-fiscal.ts`](../../../apps/api/src/seed/simulation/online-fiscal.ts)): the day's online payments and refunds recorded their receipts in real time and opened the shift with the first one; the seed closes it with its Z-report, registers the online queue with the stub and moves the shift and its documents to the simulated day (`backdateOnlineShifts`), with the receipt mails written as sent. A day without online receipts has no shift;
  - weekly counts at stores and monthly counts at warehouses;
  - some drafts and cancelled documents.

## Online orders

Each store receives `onlineOrdersPerStoreDay` online orders a day (`tiny` 3-5, `demo` 1-3, `volume` 0-2; [`online-orders.ts`](../../../apps/api/src/seed/simulation/online-orders.ts)). Every step calls the service the HTTP API calls and is backdated right after it runs.

| Step                                          | Network time                                | Service                                                                                                                          | Stock                    |
| --------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Cart: create (with the store), lines          | real time (the cart is deleted at checkout) | `CartService.create` (a signed-in buyer: `open`), `setItem`                                                                      | none                     |
| Place                                         | 11:00-14:30, spread                         | `OrdersService.placeFromCart` (the contract schema parses the body first)                                                        | reserves                 |
| Pay online                                    | place + 1-5 min                             | `PaymentsService.start` with the default provider; a `pending` answer (LiqPay) is then `settle`d `completed`, the webhook's path | none                     |
| Abandoned payment (about 8% of online orders) | place + 15 min                              | `OrderTransitions.changeState(tx, id, 'cancel', null)`, as `PaymentExpiry` does                                                  | releases                 |
| Staff cancel (about 2% of confirmed orders)   | 14:45                                       | `OrdersService.transition` as the admin                                                                                          | releases                 |
| `start_assembly`                              | 15:05-15:15                                 | `OrdersService.transition` as a florist of the store (the handler of `POST /orders/{number}/transitions`)                        | none                     |
| `mark_ready` (pickup)                         | 15:15-15:25                                 | same; sets `pickup_expires_at` (ready + the store's hold) and `pickup_reminder_at`                                               | none                     |
| Handover (pickup)                             | 16:00-19:30, among the counter sales        | `PosHandovers.handOver` as a florist; an `in_store` order pays the whole amount in cash or by card (60/40) inside the open shift | consumes (`sale_online`) |
| Not collected (about 5% of pickups)           | next day 15:26, once the hold has ended     | `changeState(tx, id, 'expire_pickup', null)`, as `PickupExpiry` does                                                             | releases                 |
| `dispatch` (courier)                          | slot start minus 20 min                     | `OrdersService.transition` as a florist (couriers hold no order permission)                                                      | consumes (`sale_online`) |
| `complete` (courier)                          | inside the slot, 10 min from either edge    | same                                                                                                                             | none                     |

**Order content.** 1-3 distinct lines planned from the store's available stock: about half are bouquets (a stocked kit on the shelf, 70%, or a made-to-order kit whose components are all available), the rest plain variants weighted by popularity; quantities from the tables of the counter sales. No custom bouquets (POS only). About 55% of the orders are pickups (paid `in_store` or `online`, 50/50), about 45% couriers (always `online`). A courier point is a random bearing and distance from the store inside the farthest delivery zone the goods total allows (`minOrderTotal`), with a short Ukrainian street address. About 30% of orders name another recipient with a card message, some anonymous. About 40% belong to a seeded customer; guests get a generated name and phone, half of them an email `guest.<n>@seed.flower.test`. Locale `uk` 70%, `en` 30% (as far as `LOCALES` holds them). No promo codes (promotions are evaluated against the real clock, so a code valid now may not have been valid on the simulated day).

**Day order.** The ledger of a stock key must stay in time order, so the steps that move stock run in the order of their business time: close pending transfers 08:00, receipts, transfers, **online placements 11:00-14:45**, assemblies 15:00, **online preparation 15:05-15:26** (and the expiry of yesterday's uncollected pickups), **one timeline per store 15:30-19:30** (counter sales, handovers, courier dispatches and deliveries in time order; `runSales` takes the online events as extra timeline events), write-offs 20:00, counts. Placements, preparation, deliveries and expiries move no stock; handovers and dispatches do, and they sit in the sales window. Orders live one day: only uncollected pickups reach the next one. The last day's uncollected pickups stay `ready_for_pickup`, so the POS pickup list is not empty until their hold ends: once `pickup_expires_at` has passed on the real clock, the first tick of a running API's `PickupExpiry` expires them.

**Reservations and planning.** Online orders reserve stock from 11:00, and reservations lower `physical - reserved`, not `physical`. Assemblies and counter sales therefore plan from the available quantity (`readLocationAvailable` in `state.ts`), or they would take reserved pieces and a later handover would fail with `409 insufficient_stock`. Write-offs and counts plan from physical stock (they run after every consuming step of the day, and an uncollected pickup is never consumed: it expires and releases).

**Courier windows.** Courier orders use only windows that start at 16:00 or later (Monday to Saturday 16-18 and 18-20; Sunday has none, so Sunday's orders are pickups). Earlier windows would need the whole day executed as one timeline. `DeliverySlotsService.book` refuses a slot that has started, so the order is placed into an upcoming slot and the backdating moves the booking: `booked - 1` on the upcoming row (deleted when empty), `booked + 1` on the row of the simulated window (inserted when missing), and the shipment's slot reference and times. The seed counts its own bookings per window and never exceeds the schedule capacity.

**Outbox and mail.** The seed has no outbox. Its `Outbox` stub discards the topics orders add (`orders.state-changed`, `notifications.requested`, so nothing reaches the POS feed or a mail server; `orders.sale-posted`, because the seed rebuilds the real-time rollup itself) and still throws for any other topic. The notification rows of an order step are written as already `sent` at the step time.

## Returns

[`returns.ts`](../../../apps/api/src/seed/simulation/returns.ts) books returns through `ReturnsService` as a florist of the store, then backdates them (`backdateReturn` in [`backdate.ts`](../../../apps/api/src/seed/backdate.ts)). See [Returns](../orders/returns.md).

- **Complaints and unused items** (`runReturns`, 20:10 network time): about 2% (`RETURN_SHARE`) of the completed orders of a store from the last 36 hours that have no return yet come back, one piece of one line. About a quarter of them (`RESTOCK_SHARE`), when a line can be restocked, are an unused item put back on the shelf (`changed_mind`, `restock`); the rest are quality complaints thrown away (`quality`, `write_off`). Every one is received.
- **Failed deliveries** (`failDelivery`): about 1% (`DELIVERY_FAIL_SHARE`) of the courier deliveries are not accepted. The whole order comes back with reason `delivery_failed`, every line `write_off`, in place of the order's `complete`; the receive moves the order to `returned`.
- **Left open:** the second-to-last day leaves one return `cancelled`, the last day one `authorized`. A run with no received return by its last days (`tiny`) forces one.

## Refunds

[`refunds.ts`](../../../apps/api/src/seed/simulation/refunds.ts) refunds through `RefundsService` as an admin, then backdates them (`backdateRefund` in [`backdate.ts`](../../../apps/api/src/seed/backdate.ts)). See [Refunds](../payments/refunds.md).

- **Online returns** (`runRefunds`, 20:12 network time, right after the returns are received): about 70% (`REFUND_SHARE`) of the received returns of online orders with no refund yet are refunded with reason `return`, the whole limit or half of it (`FULL_SHARE` 50%), through the fake provider.
- **Counter returns** (`runCounterRefunds`, 19:40 inside the store's open shift, before the 19:50 collection): at most one a day per store, for a return of a counter sale, in the method the customer paid with; a cash refund also writes its `refund` cash operation. An empty drawer skips it.
- **Closed without refund** (PAY-06): about 5% (`WAIVE_SHARE`) of the received returns that are due are closed without refund, rolled once on the receive day (a return is not rolled again), with one of four fixed notes, then backdated. The demo profile shows a few. Return refunds respect the per-return limit.
- **Cancelled orders:** about one cancelled or expired paid online order a day is refunded in full with reason `order_cancelled`.
- **Left open:** the last day leaves one refund `pending` (the provider call is made to throw once). A run with none of these kinds in its last three days (`tiny`) forces one of each.

## Stock targets

Receipts and transfers refill each location to a target level. The targets come from a demand model ([`demand.ts`](../../../apps/api/src/seed/simulation/demand.ts), [`targets.ts`](../../../apps/api/src/seed/simulation/targets.ts)) built from the planners' own constants, so changing a sale parameter moves the stock with it.

- **Bouquet types per store.** A store assembles as many stocked kit types as it sells bouquets in about two days (`KIT_TYPES_DAYS`; 5 of 18 in `demo`). The types are consecutive kits of one shuffled ring, so the stores together cover every kit the counter sells. A kit without a price or not visible on the storefront is never assembled. Each type has a bouquet target of `max(1, ceil(daily bouquet demand × 1.5))`.
- **Carried variants.** A store carries the components of its kits plus a popularity-weighted pick of the variants the counter sells, up to `storeAssortment`. A perishable pick that would not sell one piece within its shelf life is dropped (repeated until stable, because dropping one raises the others' share), so a store may carry fewer than `storeAssortment.min`. Variants that are neither sold nor components are never carried.
- **Expected demand** of a variant per store and day: its share of the counter's plain lines (tickets × lines per ticket × the share of plain lines × its popularity share) times the mean quantity of a line, where the line is capped by the store's level (a level of 2 cannot sell a bunch of 7; solved as a fixed point). Online orders add their plain lines (orders × mean lines × the plain share) to the same shares, and their stocked kit lines to the bouquet demand; made-to-order kits, which take their components at handover, are left out. A component adds its recipe quantity times the daily demand of each of the store's kits that use it.
- **Store level:** perishable `max(1, ceil(demand × 2.5))` (transfers run Monday to Saturday, so Saturday's delivery covers Sunday, plus a margin); packaging, gifts and plants 2-8 by popularity. A component is kept at least at the sum of its recipe quantities times the bouquet target over the store's kits, so every type can be assembled at once.
- **Warehouse level:** 1.5 times the sum of its stores' levels; for packaging, gifts and plants plus the stores' demand over the 14 days until their next delivery.

## Guards

- `NODE_ENV=production` is refused.
- `monobank` or `wayforpay` as the first of `PAYMENT_PROVIDERS` is refused: every online order would open a real payment. Run the seed with `PAYMENT_PROVIDERS=fake`.
- A database that a process with scheduled jobs uses right now (`pnpm dev`, the worker) is refused: its `PickupExpiry` would expire the orders of the past while the seed still plays them ([journal](journal.md)). Such a process names its connections `flower-jobs`, and the seed looks for the name in `pg_stat_activity`. An API with `OUTBOX_RELAY=off` runs no jobs and may stay.
- A database that holds business data is refused unless `--reset` is given. The message names the filled tables.
- `--reset` truncates every table of the `public` schema **except `users`** (the list comes from the catalog, so new modules are included automatically), restarts identities (document numbers start from 1 again) and deletes staff whose email ends in `@seed.flower.test`. The owner and all other staff are kept. The `drizzle` and `nest_outbox` schemas are not touched. Sessions of deleted staff stay in Redis and fail authentication.

Code: [`guards.ts`](../../../apps/api/src/seed/guards.ts), [`reset.ts`](../../../apps/api/src/seed/reset.ts).

## Separate database

`--database <name>` creates the database on the configured server if it does not exist, applies the Drizzle migrations and the outbox schema (the same as `pnpm db:migrate`) and seeds it. The name must be lower case letters, digits and `_`; `postgres` and names starting with `template` are refused. `pnpm db:verify --database <name>` checks it. Code: [`target-database.ts`](../../../apps/api/src/seed/target-database.ts).

## How it works

- **Services, not SQL.** The seed starts a Nest application context and calls the same services as the API, so every rule of a module applies.
- **Inputs parsed by the contract.** Services skip the HTTP validation (duplicates, bounds), so the seed parses every input with the zod schema of the module's `<module>.contract.ts` before the call. See the [journal](journal.md).
- **The database is the simulation state.** Each day starts from the stock the database holds (read-only reads of the inventory tables). This is the one place where a tool reads other modules' tables; modules themselves never do.
- **Online orders** are backdated by [`backdateOrderStep`](../../../apps/api/src/seed/backdate.ts) (kinds `place`, `pay`, `transition`, `mark_ready`, `consume`, `release`, `handover`). A UUIDv7 mark is taken in Node just before the step: row ids are UUIDv7 from Node, so `id > mark` selects exactly the rows the step created (`state_changes`, notifications, payments, cash operations, movements) without comparing timestamps. Moved columns: `orders` (`placed_at`, `created_at`, `updated_at`, `payment_expires_at`, `pickup_expires_at`), `order_items`, `order_adjustments`, `shipments`, `shipping_rates`, `stock_reservations` (`created_at`, `closed_at`), `payments` (`created_at`, `updated_at`, `settled_at`), `cash_operations`, `state_changes`, `notifications` (`created_at`, `updated_at`, `sent_at`), `delivery_slots` (`created_at`, `updated_at`, `booked`) and the `sale_online` movements with their batches and consumptions.
- **Counter sales** are backdated by [`backdateSale`](../../../apps/api/src/seed/backdate.ts): the order (`placed_at`, `created_at`, `updated_at`), items, shipment, shipping rate, payment (`created_at`, `updated_at`, `settled_at`), `state_changes`, the closed stock reservations, and the order's `sale_pos` movements with their batches and consumptions, all found by the order id. The `SeedModule` imports `PosModule` and provides a bare Prometheus `Registry` (payments and notifications register counters on it; the seed serves no metrics).
- **Backdating.** Services stamp `now()`. After each step (one service call) [`backdateStep`](../../../apps/api/src/seed/backdate.ts) moves the document columns, the movements it wrote, and their batches and consumptions to the simulated business time. Rows are found by keys (document id, `source_type` + `source_id`, `movement_id`), never by comparing timestamps: clock skew between Node and PostgreSQL cannot leave a row behind and the cost does not grow with the ledger.
- **Not atomic.** The backdating is a separate statement after the service call. A crash in between leaves a row with the real time; rerun with `--reset`.

## Limitations

Counter sales and online orders happen in the afternoon only (sales 15:30-19:30, online placements 11:00-14:45), after the day's transfers and assemblies; courier orders use the windows from 16:00, so the morning and midday slots stay empty. The history ends yesterday: no order is in progress "today" (apart from yesterday's uncollected pickups). Seeded online orders carry no promo code and no failed card payment (returns and refunds: see [Returns](#returns) and [Refunds](#refunds)). A sale costs about 0.1 s and an online order takes several service calls (about 0.2 s of the run each on `demo`), so `demo` and `volume` use few of them per store a day to keep the run time; the stock targets follow that demand instead.

Measured on `demo` (seed 42, 90 days, PLT-21): warehouses received about 78,200 pieces; stores sold about 15,300 pieces at the counter and 2,700 online (890 online orders: 797 completed, 65 cancelled of which 19 by staff, 28 pickups expired) and used about 51,500 stems in 1,768 bouquets; about 6,000 pieces wilted (7.6%: 3,900 at stores, 2,100 at the warehouse). The run takes about 9.1 minutes (6.1 before PLT-21). PLT-20 alone (no online orders, counter sales planned from physical stock) received about 49,700 pieces and wilted 10.4%; before PLT-20, with fixed levels of 10-40 pieces per perishable variant, about 455,000 of 521,000 received pieces (87%) wilted. In `tiny` (14 days, 15-25 sales and 3-5 online orders a store a day) the run takes about 70 s.

The demand model is an estimate: it ignores stock-outs that move a buyer to another variant, and supplier packs (flowers by 10, greenery by 5) still leave some slow movers to wilt at the warehouse. There is no seasonality (holidays, weekdays).

## Invariants (`pnpm db:verify`)

Stop `pnpm dev` first, as for the seed: both commands run `nest build`, which empties `apps/api/dist` under the running API, and it stops answering until its next rebuild ([journal](journal.md)).

At the end of a run the seed refreshes the [analytics views](../analytics/README.md#refresh) (an explicit refresh that waits for the lock), so they show the simulated history. Before that, after the history is backdated, it rebuilds the [real-time sales rollup](../analytics/README.md#real-time-rollup) from the documents (log line `Realtime sales rollup: N rows`); the stub discards `orders.sale-posted`. `db:verify` has five `analytics_*` checks; it refreshes the views inside a transaction it rolls back.

`pnpm db:verify` runs 94 read-only checks of the data rules; the full list with the rule of each check is in [Seed invariants](seed-invariants.md). A new data rule gets its check in the same pull request (see [Extension rule](#extension-rule)).

## Extension rule

Every feature that adds data extends the seed and the checker in the same pull request:

1. Add the data to the seed: master data in [`master-data.ts`](../../../apps/api/src/seed/master-data.ts), or a simulated document type in `simulation/` with a `backdateStep` after each step.
2. Add its invariants to `INVARIANTS`.
3. Add a negative case to [`seed.e2e-spec.ts`](../../../apps/api/test/seed.e2e-spec.ts): corrupt the data in a transaction and check that the invariant names it.
