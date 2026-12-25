---
title: Seed invariants
module: platform
kind: reference
audience: [developer]
---

# Seed invariants (`pnpm db:verify`)

[`invariants.ts`](../../../apps/api/src/seed/invariants.ts) holds a list of SQL queries, each selecting the rows that break a rule. Seven checks (the first six below and `reserved_qty_matches_reservations`) live in [`ledger-checks.ts`](../../../apps/api/src/inventory/ledger-checks.ts) in the inventory module and `db:verify` includes them first: the nightly [ledger reconciliation](../inventory/ledger.md#reconciliation) runs the same SQL in production. The runner is `runDataChecks` in [`data-checks.ts`](../../../apps/api/src/database/data-checks.ts). The command is read-only, prints a tick or a cross per check with up to five sample rows, and exits with code 1 if any check fails.

The time checks tolerate 60 seconds of clock skew: PostgreSQL's `now()` and Node's clock differ by milliseconds and concurrent transactions may commit out of start order, while a forgotten backdating step is off by hours or days.

## Checks

- `stock_equals_ledger` — `physical_qty` equals the sum of the key's movements; every key with movements has a stock row
- `qty_after_chain` — each movement's `qty_after` is the previous one (id order) plus its `qty`
- `batches_equal_stock` — open batches of a key add up to its `physical_qty`
- `batch_remaining_equals_consumptions` — `qty_remaining` equals `qty_received` minus the batch's consumptions
- `movements_match_batches` — an adding movement creates one batch of its qty; a removing one consumes exactly its qty
- `batch_location_matches_movement` — a batch and its consumptions share location and variant with their movements
- `movement_source_state` — a movement has the matching type and comes from a document that moved stock (assemblies included; a return: received)
- `document_lines_match_movements` — lines of posted, shipped or received documents point to a movement of their variant and qty; draft and cancelled ones to none
- `transfer_received_balances` — per line, `transfer_in` is `qty_sent` and `transfer_loss` is the shortfall; a shipped transfer has neither
- `assembly_movements_match_lines` — every `assembly_consume` / `assembly_produce` movement belongs to exactly one component / item row of a posted assembly, and every such row has its movement (variant, quantity, location); drafts and cancelled assemblies have none
- `assembly_costs_add_up` — a posted assembly costs the sum of its items, an item the sum of its components; the produced batch unit cost is the item cost per bouquet rounded half up
- `assembled_variants_are_stocked_kits` — assembly lines name kit variants
- `kits_not_nested` — a kit component is not itself a kit
- `components_only_on_kits` — only kit variants have components
- `made_to_order_has_no_stock` — made-to-order variants have no movements
- `prices_only_on_sellable` — no price on the live master of a live product that has live non-master variants
- `media_variant_of_product` — a photo bound to a variant is bound to a variant of its own product
- `media_positions` — photo positions are not negative
- `media_storage_key_format` — a photo object key is `media/products/<product_id>/<file>`
- `taxon_photos_consistent` — the photo of a category belongs to a category that is not deleted, and its object key is `media/taxons/<taxon_id>/<file>`
- `translations_not_empty` — a translation row has at least one field and no blank one (repeats the CHECK constraints, catches a dropped one)
- `orders_have_their_shipment` — every order has its one shipment at the order's store, and `orders.shipment_state` equals the shipment state
- `order_state_matches_shipment` — the order state fits the shipment method and state (allowed triples of order state, method and shipment state; `returned` goes with a `returned` shipment)
- `shipments_have_their_selected_rate` — every shipment has exactly one selected rate, of its own method
- `order_shipping_matches_rate` — `orders.shipment_total` equals the selected rate's cost and the sum of the order's `shipping` adjustments; shipment-level adjustments belong to the order's own shipment
- `delivery_slots_booked_matches_shipments` — `delivery_slots.booked` equals the number of non-cancelled shipments holding the slot
- `shipment_slot_matches_slot_row` — a shipment's `slot_start` / `slot_end` and store equal its slot row's
- `reserved_qty_matches_reservations` — `location_stocks.reserved_qty` equals the sum of the active reservations of its key
- `no_active_reservation_of_closed_order` — no active reservation belongs to an order that is completed, returned, cancelled, expired or already with the courier
- `order_payment_total_matches_payments` — `orders.payment_total` equals the sum of the order's completed payments
- `online_orders_past_placed_are_paid` — an online order that is not `placed`, `cancelled` or `pickup_expired` has `payment_state = paid`, or `partially_refunded` / `refunded` after a refund (PAY-01, PAY-03)
- `pos_orders_are_completed_sales` — a `pos` order is `completed` (or `returned` later) and `paid` in full by a `pos` payment, has its sale key and no contact (POS-01); a refund may have moved its payment state to `partially_refunded` or `refunded`
- `sale_movements_match_order_channel` — a `sale_pos` movement comes from a `pos` order and a `sale_online` one from an `online` order (POS-01)
- `custom_bouquet_lines_match_components` — a `custom_bouquet` line has at least one component and `unit_price` equal to the sum of component `unit_price x qty`; a `variant` line has none (POS-04)
- `custom_bouquets_only_at_pos` — `custom_bouquet` lines belong to `pos` orders only (POS-04)
- `custom_bouquet_movements_match_components` — a sold bouquet line consumed its components x line qty per variant, and the `sale_pos` movements of its order equal the consumed reservations (POS-04)
- `pos_discounts_within_limit` — the manual discounts of a counter sale above the limit of that moment name who allowed them, and no order has both a promotion and a manual discount (POS-06)
- `pos_discount_approvals_match_sale` — a used discount approval belongs to a sale at its store, by its approver, of at most its percent (POS-06)
- `pos_payments_have_cash_operation` — every counter payment has exactly one `payment` operation of its amount, cash rounding and method in a shift of the order's store, and every payment operation has such a payment (POS-02, POS-07)
- `cash_operations_inside_shift` — a cash operation lies between the open and the close of its shift (POS-02)
- `closed_shift_expected_cash_adds_up` — a closed shift's `expected_cash` is opening cash + cash payments + cash in - cash out - cash refunds, cash payments and refunds with their rounding (POS-02, PAY-03, POS-07)
- `shift_expected_cash_never_negative` — the running expected cash of a shift never goes below zero; a cash refund counts as money out, payments and refunds with their rounding (POS-02, PAY-03, POS-07)
- `cash_rounding_matches_shift_step` — the `cash_rounding` of a payment or refund operation is the amount rounded half up to its shift's `cash_rounding_step`, minus the amount, for cash with a step; 0 for card and for a shift without a step (POS-07)
- `refund_cash_rounding_only_counter_cash` — only a refund of a `pos_cash` payment has a `cash_rounding`; refunds of card and online payments have 0 (`refunds` has no method column for a CHECK) (POS-07)
- `completed_orders_are_paid` — a `completed` or `returned` order was paid (`payment_state` is `paid`, or `partially_refunded` / `refunded` after a refund) and has `payment_total >= total`: the goods leave only for a paid order (POS-05, PAY-03)
- `counter_payments_on_in_store_orders` — a `pos_cash` / `pos_card` payment belongs to an `in_store` order, a counter sale or an in-store pickup (POS-05)
- `online_orders_have_contact` — an `online` order has the name and phone of its buyer (POS-01)
- `contact_mobile_matches_phone` — the normalised mobile number of an order is its contact phone; it shows guest orders to the owner of the number (IAM-05)
- `address_book_within_limit` — a customer has at most 20 saved addresses and 20 saved recipients (IAM-06)
- `content_waiting_revision_is_last` — a content page has at most one revision that waits for its time, and nothing published after it that it would replace (CNT-01)
- `content_photos_exist` — every photo named in the draft or a revision of a content page, covers included, belongs to that page (CNT-01, CNT-04)
- `content_topics_match_kind` — the rubric of an article is a rubric, and its tags are tags (CNT-04)
- `live_articles_are_complete` — every published version of an article has a summary and a cover, of a news item a summary, in every language (CNT-04, CNT-06)
- `holiday_links_are_articles` — the page a holiday leads to is an article (CNT-05)
- `ordered_cart_is_gone` — the cart an order was placed from no longer exists: placing the order deletes it in the same transaction (IAM-07)
- `payment_deadline_only_while_awaiting_payment` — `orders.payment_expires_at` is set exactly for online orders whose payment is `pending` or `failed`
- `order_payment_method_fits_shipment` — a courier order is paid online, and an `in_store` order has no `online_card` payment
- `refunds_within_payment` — a refund belongs to a completed payment of its own order, store and provider, and the pending and completed refunds of a payment add up to at most its amount (PAY-03)
- `order_refund_total_matches` — `orders.refund_total` equals the sum of the order's completed refunds (PAY-03)
- `payment_state_matches_refunds` — `refunded` when the completed refunds equal everything paid, `partially_refunded` while some of it is refunded and some is not; a refunded cancelled or expired order may hold a late payment on top, listed by `GET /orders?refundDue=true` (PAY-03)
- `return_refunds_within_returned_value` — each return's `refunded` is at most its `refund_value`; per order, the `refunded` sums of its returns equal its pending and completed `return` refunds (per order, not per return: the PAY-06 backfill spread refunds made under the old per-order limit over the returns in received order); each `return` refund points at a received return of the same order (PAY-03, PAY-06)
- `return_values_add_up` — the `refund_value` of an order's received returns adds up exactly to the order's returned value (PAY-06)
- `fiscal_shift_documents_complete` — in a cash shift with a `shift_open` document, every cash operation has exactly one fiscal document of its kind, amount, method and cash rounding (payment → `sale`, refund → `return`, `cash_in`, `cash_out`); a closed shift has exactly one `shift_close`; `shift_open` has the shift's lowest `seq`, `shift_close` the highest (FSC-01)
- `fiscal_documents_same_store` — a fiscal document's store is its cash shift's store (FSC-01)
- `fiscal_shift_registered_in_order` — within a cash shift, no document is registered before its `shift_open` or after its `shift_close`: the register saw them in order (FSC-01)
- `fiscal_receipt_lines_add_up` — the lines of a `sale` or `return` document add up to its amount (FSC-01)
- `fiscal_return_related_sale` — a return document's related document is the `sale` of the same payment (FSC-01)
- `fiscal_online_one_open_shift` — at most one online fiscal shift is open (FSC-02)
- `fiscal_online_receipt_matches_money` — every online `sale` belongs to a completed provider payment (not the counter) and has its amount, every online `return` to a completed refund of that payment with its amount (FSC-02)
- `pos_refunds_have_cash_operation` — a completed refund of a counter payment has exactly one `refund` operation of its amount, cash rounding and method in a shift of the order's store, and every refund operation has such a refund (PAY-03)
- `order_totals_match_rows` — order totals equal the sums of the order items and adjustments, and an item's `adjustment_total` equals the sum of its own adjustments (ORD-06)
- `active_redemption_has_promotion_adjustment` — every redemption not released has an order with a `promotion` adjustment whose `source_id` is its promotion
- `promotion_adjustments_have_one_redemption` — an order with `promotion` adjustments has exactly one redemption of that promotion
- `redemption_released_with_order` — a redemption is released exactly when its order is cancelled or expired
- `state_changes_match_current` — every order (`state`, `payment_state`), payment, shipment, return and refund has history, and its latest `next_state` equals the current column
- `state_changes_chain_continuous` — the first row of each entity and field has `previous_state` null; every next row's `previous_state` equals the prior `next_state`
- `settings_single_row` — exactly one `settings` row exists
- `settings_valid` — the currency and country are well-formed and the time zone is known to PostgreSQL
- `no_future_timestamps` — documents, movements, orders, state changes, payments and notifications are not dated in the future
- `analytics_sales_match_orders`, `analytics_variant_sales_match_location_sales`, `analytics_returns_match_documents`, `analytics_waste_matches_documents`, `analytics_realtime_sales_match_views` — the [analytics views](../analytics/README.md#data-checks) equal the documents they summarise: orders, revenue and cost of sales; variant rows against location rows; received returns; every waste category (ANL-01); the real-time rollup grouped by business day equals the location sales view (ANL-02, holds when the outbox is drained). `db:verify` refreshes the views inside a transaction it rolls back
- `ledger_times_match_documents` — a movement is stamped at the step of its document (assemblies: posted; a return: received); its batch and consumptions at the movement time
- `ledger_time_follows_order` — within a stock key, movement time does not go backwards in id order
- `document_times_ordered` — document steps happen in order: created, counted, posted or shipped, received, closed; a return is received after it was created
- `state_change_times_follow_order` — within an order, `state_changes.created_at` does not go backwards in id order, and the first row is at `placed_at` (PLT-21)
- `pickup_expired_after_deadline` — a `pickup_expired` order has a pickup deadline and its `expire_pickup` row is at or after it (PLT-21)
- `return_qty_within_order_line` — the items of the `authorized` and `received` returns of an order line add up to at most the line quantity, and an item points at a line of its own return's order (ORD-04)
- `returns_only_of_sold_orders` — every return belongs to an order that is `in_delivery`, `completed` or `returned`, at the order's location (ORD-04)
- `return_movements_only_when_received` — movements with source `return` are `return` or `write_off` movements of a received return at its location; a received return's `total_cost` equals the cost of its return batches and of its items; a return `write_off` consumes only batches its own return created; items of a return that is not received have no cost (ORD-04)
- `returned_orders_fully_returned` — an order is `returned` exactly when the `restock` and `write_off` items of its received returns cover every line quantity (ORD-04)
- `courier_slot_holds_delivery` — a courier order with a slot is dispatched before the slot ends and, once completed, delivered inside it (PLT-21)

The fiscal checks (`fiscal_*`) also cover the online register (FSC-02): one `shift_open` and a `shift_close` exactly for a closed online shift, none out of place; an online receipt has its order's store and a shift document none; registration order within an online shift; lines add up; the related sale.
