---
title: Quick sale
module: pos
kind: reference
audience: [developer]
---

# Quick sale

A counter sale of goods already on the shelf, paid at once, inside an open [cash shift](cash-shifts.md). One request, one transaction; the ticket on the screen is not stored until "Complete sale". Overview: [POS module](README.md). Staff steps: [Sell at the counter](guides/quick-sale.md).

## Flow

```mermaid
sequenceDiagram
  participant UI as /pos (admin)
  participant API as POST /pos/sales
  participant DB as PostgreSQL

  UI->>API: Idempotency-Key, locationId, lines, bouquets, discounts or promo code, paymentMethod, expectedTotal
  API->>DB: BEGIN, advisory lock on the key, sale with this key? return it
  API->>DB: store active? shift row FOR SHARE (none: 409 shift_not_open)
  API->>DB: order (channel pos, placed) + items + pickup shipment, reserve stock (FOR UPDATE)
  API->>DB: total = expectedTotal? else 409 pos_total_changed
  API->>DB: payment pos_cash / pos_card, completed, order paid, cash operation (payment)
  API->>DB: event sell: order completed, shipment delivered, reservations consumed (sale_pos, FIFO cost)
  API->>DB: COMMIT
  API-->>UI: 201 the sale
```

[`PosSales.sell`](../../../apps/api/src/pos/pos-sales.service.ts), in one `db.transaction()`:

1. `assertLocationAccess(user, locationId)`: `403` outside the user's locations.
2. `pg_advisory_xact_lock` on the key. Same-key requests queue here, so the second finds the first one's sale.
3. `OrdersService.findPosSale(tx, key)`: a sale with this key exists, so it is returned (`201`, same body, whatever the repeat's body says). Made at another store: `409`.
4. The store is checked active (`404` for a warehouse or unknown id, before any shift check), then `CashShifts.lockOpenShift` takes the store's open shift `FOR SHARE`: none is `409 shift_not_open` ([Cash shifts](cash-shifts.md#locking)).
5. `PosTickets.price` computes the ticket with its discounts, fees and promo code, and a discount above the limit is checked for its approval ([Discounts, fees and promo codes](discounts.md)). `OrdersService.createPosSale` writes the order, its lines, the stock reserved and the pickup shipment ([Orders](../orders/orders.md#counter-sales-pos)).
6. The computed total is compared with `expectedTotal`; for cash, the total rounded to the shift's step is compared with `expectedCashDue` ([Cash rounding](cash-shifts.md#cash-rounding-pos-07)), and a cash due of 0 is refused.
7. `PaymentsService.recordCounterPayment`: the payment for the whole total ([Payments](../payments/payments.md#counter-payments)), then `CashShifts.recordPayment` writes its `payment` operation in the shift.
8. `OrderTransitions.changeState(…, 'sell')`: the order becomes `completed`, the shipment `delivered` (event `hand_over`), the reservations are consumed with movement type `sale_pos` and the FIFO cost is written to the lines. The actor of every `state_changes` row is the cashier.

The stock rows are locked as at online checkout (`StockLedger.lockStocks`), so a counter sale and an online order of the last piece cannot both win; the loser gets `409 insufficient_stock` and nothing is written. Stock goes through a reservation (`reserve` then `consume` in one transaction) to reuse the kit logic (a `made_to_order` bouquet consumes its components) and the locking.

## What is sellable

What the storefront sells: variants that `CatalogService.storefrontVisible` accepts (live, sellable, of an active product) and that have a selling price. A variant hidden online is not sold at the counter. A line outside this set is `409`, the message names the variants. Prices come from the same `PriceCalculator` as the cart. The only adjustments are the ones of the ticket: discounts, florist fees and a promo code ([Discounts, fees and promo codes](discounts.md)); there is no shipping cost, the pickup rate is free.

## Rules

- **Location:** an active store, not a warehouse, that the user may access. Not an active store: `404`; no access: `403`.
- **Lines:** `lines` is optional (default `[]`), up to 100, `qty` 1 to 1000, no variant twice (`400`). `bouquets` (default `[]`) are custom bouquets, see [Custom bouquet](#custom-bouquet). The ticket needs at least one line or bouquet, and lines + bouquets are at most 100 (`400`).
- **Permission:** `pos:sell` (owner, admin, florist; not courier), see [roles](../identity/roles.md).
- **Open shift:** the store must have one, for cash and for card. An idempotent repeat of a sale is returned before the shift check, also after the shift closed.
- **Payment:** `pos_cash` or `pos_card`, always the whole total. No split payment. The change of a cash sale is shown on the screen only and is not stored. A cash payment keeps the exact total in `amount`; the signed rounding to the open shift's step is stored beside it (`cashRounding`) and in the cash operation, and the drawer gets `amount + cashRounding`.
- **No contact:** the order has `contact: null`; the notifier sends nothing for `sell`.
- **`expectedTotal`** (minor units, required): the total shown to the customer. A different computed total (a price changed meanwhile) is `409` with code `pos_total_changed` and the new `total`; the transaction rolls back and nothing is written. The customer never pays a different amount than shown.
- **`expectedCashDue`** (minor units, required for `pos_cash`, forbidden for `pos_card`, else `400`): the cash due shown, the total rounded to the shift's step (the total itself when the shift has no step). A different value is `409 pos_total_changed`, nothing is written. A cash due that rounds to 0 is `409 cash_rounds_to_zero`: take the card.
- **Idempotency key** (rule §8.7): header `Idempotency-Key`, a UUID, required (`400` when missing or malformed). Stored in `orders.pos_sale_key`. The screen makes a new key per ticket and keeps it across retries of that ticket.

## API

Tag `pos`; the quote and the approval of a discount are in [Discounts, fees and promo codes](discounts.md#api). Both routes need `pos:sell` (shift routes: [Cash shifts](cash-shifts.md#api)) (`401` without a session).

| Method | Path                                   | What                                                                                                                                                                                                                                                                                                                                                             |
| ------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/pos/sales`                           | header `Idempotency-Key`; body `{ locationId, lines?: [{ variantId, qty, discount? }], bouquets?: [{ name, qty, components: [{ variantId, qty }], fee?, discount? }], discount?, couponCode?, approvalId?, paymentMethod, expectedTotal, expectedCashDue? }` → `201` the staff order view (channel `pos`) plus `payment`; `400`, `403`, `404`, `409` (see below) |
| `GET`  | `/pos/locations/{locationId}/products` | query `q?`, `kitType?` (`none` \| `stocked` \| `made_to_order`), `limit?`, `cursor?` → cursor page of `{ variantId, productName, label, sku, unitPrice, kitType, availableQty }`; `400`, `403`, `404` (not an active store)                                                                                                                                      |

`409` of `POST /pos/sales`: `insufficient_stock` (the ledger body), items or bouquet components not for sale (a kit, hidden or unpriced), `pos_total_changed` (with `total` and `cashDue`, also when only the cash due differs), `cash_rounds_to_zero`, `COUPON_NOT_APPLICABLE` (with `reason`), `pos_total_zero`, the key was used at another store, `shift_not_open` (the store has no open shift, or it closed while the sale waited).

`GET /orders` and `GET /orders/{number}` list and show POS sales (`channel: 'pos'`).

### Product search

`PosSales.products` uses `CatalogService.counterVariants`: the variants above, newest first (keyset on the variant id, `paginationQuery`, `toPage`). `q` (1 to 100 characters) matches the product name or the SKU, case-insensitive; omitted lists everything. A master variant is listed only while the product has no other live variant. `kitType` keeps only variants of that kit type (the bouquet builder asks for `none`). `label` holds the option values in the order of the product's option types. `availableQty` is what the store can sell now, from `AvailabilityService` (a `made_to_order` bouquet: how many its components make); `0` is listed, not hidden.

## Custom bouquet

The florist builds a bouquet from what is in the store and sells it as one line (POS-04, [#71](https://github.com/DevAgassi/flower-network/issues/71)). The request carries it in `bouquets` next to `lines`; the rest of the flow is unchanged.

```mermaid
sequenceDiagram
  participant UI as /pos (admin)
  participant API as POST /pos/sales
  participant DB as PostgreSQL

  UI->>API: lines + bouquets [{ name, qty, components }], expectedTotal
  API->>DB: order items: one per line, one per bouquet (kind custom_bouquet)
  API->>DB: order_item_components: snapshot of each component
  API->>DB: reserve: a bouquet line holds its own components (qty x component qty)
  API->>DB: sell: sale_pos movements of the components (FIFO), cost on the bouquet line
  API-->>UI: 201 the sale, bouquet line with its components
```

- **Request:** `bouquets` is optional, 0 to 20 ([`pos.contract.ts`](../../../apps/api/src/pos/pos.contract.ts)). Each bouquet: `name` (1 to 100 characters, trimmed), `qty` (1 to 100) and `components` (1 to 50 of `{ variantId, qty }`, `qty` 1 to 1000 pieces per bouquet, no variant twice). A variant may be in `lines` and in a bouquet: the demand is summed.
- **What can be a component:** what the counter sells (see [What is sellable](#what-is-sellable)) and `kit_type = 'none'`: no kit inside a bouquet, as in [Bouquet composition](../catalog/composition.md). Any other variant is `409` and the message names it.
- **Price:** the `unit_price` of the bouquet line is the sum of `component price x qty`, each price from the same `PriceCalculator` as the rest of the ticket; the line `amount` is `unit_price x qty`. The florist's work is a separate charge on the line ([florist fee](discounts.md#rules)), so the unit price stays explained by the components. `expectedTotal` still protects the customer: a changed component price gives `409 pos_total_changed`.
- **Stock:** `StockReservations.reserve` accepts a line with its own `components` instead of a variant ([Reservations](../inventory/reservations.md)). `planReservation` expands it (`line qty x component qty`), sums the demand of a variant over plain lines and bouquets, and the rows are locked once. A shortage is the usual `409 insufficient_stock` naming the component variants. `sell` consumes the reservations: `sale_pos` movements of the components (source: the order), FIFO batches, and `unit_cost` / `cost` of the bouquet line from the consumed batches.
- **Data:** the line is an `order_items` row of kind `custom_bouquet` without variant and SKU; its components are rows of `order_item_components` ([Orders](../orders/orders.md#line-kinds-and-components)). The staff order view returns `kind` and `components` for every line.
- **Admin:** the "Custom bouquet" button of `/pos` opens the builder ([guide](guides/quick-sale.md#sell-a-custom-bouquet), [`bouquet-builder.tsx`](../../../apps/admin/src/components/pos/bouquet-builder.tsx), logic in [`bouquet.ts`](../../../apps/admin/src/pos/bouquet.ts)). The ticket checks availability per variant over plain lines and bouquet components together.
- **Only at the counter:** online orders and the cart never have bouquet lines.

### Decisions (POS-04)

- **A kind of order line and a components table**, not a hidden catalog variant "Custom bouquet": a fake catalog product would leak into the catalog, search, prices and analytics, and still need a per-order components table. A line without a variant is explicit (`kind`) and enforced by a CHECK.
- **Price from the components:** the price can be explained from the receipt. The florist fee came with POS-06 as a `manual` adjustment of the line, not as a part of the unit price.
- **Components are sold, not assembled:** `sale_pos` movements of the components, as for a `made_to_order` kit. No `assembly_consume` / `assembly_produce` and no [assemblies](../inventory/assemblies.md) document: the bouquet never sits in stock.

## Invariants

Checked by `pnpm db:verify` ([`invariants.ts`](../../../apps/api/src/seed/invariants.ts)):

- a `pos` order is `completed`, `paid`, has `payment_total = total`, a `pos` payment of method `pos_cash` or `pos_card`, its sale key and no contact;
- a `sale_pos` movement comes from a `pos` order and a `sale_online` one from an `online` order;
- an `online` order has the name and phone of its buyer;
- every `pos_cash` / `pos_card` payment has one `payment` operation in a shift of the store (`pos_payments_have_cash_operation`, [Cash shifts](cash-shifts.md#invariants));
- `custom_bouquet_lines_match_components`: a `custom_bouquet` line has at least one component and `unit_price` equal to the sum of component `unit_price x qty`; a `variant` line has none;
- `custom_bouquets_only_at_pos`: `custom_bouquet` lines belong to `pos` orders only;
- `custom_bouquet_movements_match_components`: a sold bouquet line consumed, per variant, its components x line qty, and the `sale_pos` movements of its order equal the consumed reservations of the order, per variant.

The database enforces the first and the last: CHECK `orders_pos_sale_key` (`channel = 'pos'` exactly when the key is set), CHECK `orders_contact`, unique index `orders_pos_sale_key_unique`.

## Decisions

- **The sale is an order** ([Orders](../orders/orders.md#counter-sales-pos)), not a separate table: one place for revenue, cost and stock.
- **No contact needed:** a walk-in customer is anonymous, so `contact_name` and `contact_phone` are nullable for channel `pos` only.
- **`sell` is a system event of the order machine,** not a staff one (not in `STAFF_ORDER_EVENTS`): only the POS creates such orders.
- **Same catalog as the storefront:** one rule for what is sold.
- **Custom bouquets:** see [Decisions (POS-04)](#decisions-pos-04).
