---
title: Cash shifts
module: pos
kind: reference
audience: [developer]
---

# Cash shifts

A cash shift is the working period of one store's cash drawer. It starts with the counted opening cash, collects every counter payment and every manual cash movement, and ends with the counted closing cash. The difference between the expected and the counted cash is the result the owner looks at. Overview: [POS module](README.md). Payments that fill a shift: [Quick sale](quick-sale.md), [Pickup handover](pickup-handover.md).

## Flow

```mermaid
sequenceDiagram
  participant F as Florist (/pos)
  participant API as API (pos)
  participant DB as PostgreSQL

  F->>API: POST /pos/locations/{id}/shift { openingCash }
  API->>DB: insert cash_shifts (one open shift per store)
  F->>API: POST /pos/sales
  API->>DB: BEGIN; shift row FOR SHARE (none: 409 shift_not_open)
  API->>DB: order + payment + sell + cash_operations (kind payment)
  API->>DB: COMMIT
  F->>API: POST /pos/shifts/{id}/operations { cash_out, amount, reason }
  API->>DB: shift FOR UPDATE; amount <= expected cash; insert operation
  F->>API: POST /pos/shifts/{id}/close { countedCash, note? }
  API->>DB: shift FOR UPDATE (waits for sales in flight); store expected and counted
  API-->>F: the closed shift with its summary (Z-report)
```

**Expected cash** = opening cash + cash payments + their rounding + cash in - cash out - cash refunds - their rounding ([cash rounding](#cash-rounding-pos-07)). Card payments and card refunds are listed in the summary but do not touch the drawer. The **difference** is `counted - expected` (negative: shortage, positive: surplus); it is derived ([`cash-summary.ts`](../../../apps/api/src/pos/cash-summary.ts)), never stored.

## Data

Module `pos` owns two tables ([`pos.schema.ts`](../../../apps/api/src/pos/pos.schema.ts), migration `0037_cash_shifts`). Amounts are `bigint` minor units of the network currency.

| Table             | Columns                                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cash_shifts`     | `id`, `location_id`, `opened_by`, `opened_at`, `opening_cash`, `closed_by`, `closed_at`, `expected_cash`, `counted_cash`, `close_note` (500), `cash_rounding_step`, `created_at`, `updated_at`                                 |
| `cash_operations` | `id`, `shift_id`, `kind` (`payment`, `refund`, `cash_in`, `cash_out`), `method` (`cash`, `card`), `amount`, `cash_rounding`, `payment_id`, `refund_id`, `order_id`, `reason` (200), `idempotency_key`, `user_id`, `created_at` |

Constraints:

- unique index `cash_shifts_one_open_per_location`: one row per store where `closed_at is null`;
- CHECK `cash_shifts_close_columns`: `closed_by`, `closed_at`, `expected_cash`, `counted_cash` are all null or all set;
- CHECK `cash_shifts_amounts`: opening, expected and counted cash are not negative;
- CHECK `cash_operations_amount`: `amount > 0`;
- CHECK `cash_operations_payment_links`: `kind = 'payment'` exactly when `payment_id` and `order_id` are set, and `kind = 'refund'` exactly when `refund_id` and `order_id` are set;
- CHECK `cash_operations_manual`: `cash_in` / `cash_out` (not payments or refunds) have `method = 'cash'`, a `reason` of 1 to 200 characters and an idempotency key;
- CHECK `cash_shifts_cash_rounding_step` (migration `0043_cash_rounding`): the step is null or above 1;
- CHECK `cash_operations_cash_rounding`: `cash_rounding = 0` unless the operation is a cash `payment` or `refund`;
- CHECK `cash_operations_cash_due`: `amount + cash_rounding > 0`;
- unique `payment_id` (one operation per payment) and unique `refund_id` (one per refund); unique `idempotency_key` where not null.

Every counter payment becomes a `payment` operation in the transaction of the sale, so the shift totals come from `cash_operations` alone: pos does not query `payments`. Order numbers come from `OrdersService.numbersByIds`, staff names from `UsersService.namesByIds` (a name not found shows as "Unknown"). The module registers the money source `pos` in `MoneySourceRegistry`: once a shift exists, the network currency is locked.

## Locking

[`CashShifts`](../../../apps/api/src/pos/cash-shifts.service.ts):

- A sale, or a handover that takes money, takes the open shift row `FOR SHARE` (`lockOpenShift`), so they run in parallel.
- Close and cash in / out take it `FOR UPDATE`. Close waits for sales in flight; a sale that waited for a close re-reads the row, finds no open shift and gets `409 shift_not_open`.
- Lock order in a sale: idempotency key, shift, stock rows. Close and cash operations lock only the shift, so there is no deadlock.
- A waiting `FOR UPDATE` does not stop new `FOR SHARE` locks while other sales still hold theirs, so under a steady stream of overlapping sales a close can wait. At counter volumes (a sale holds the lock for milliseconds) this does not happen in practice; the e2e test `refuses a sale that waited for a close` covers the order of events.
- `closed_at` and the `created_at` of operations are written with `clock_timestamp()` (not the transaction start), so "operation at or before `closed_at`" holds when a sale commits just before the close.
- Two parallel opens: the unique index decides; the loser gets `409 shift_already_open`.

## Idempotency

- **Counter refund:** `POST /orders/{number}/refunds` takes the shift `FOR UPDATE`, then the order, and looks the key up again; see [Refunds](../payments/refunds.md#idempotency).
- **Open, close:** guarded by state. A second open is `409 shift_already_open` with the open shift's id in the body (`shiftId`, an optional field of `ApiError`); a second close is `409 shift_closed`. The screen reloads the shift.
- **Cash in / out:** header `Idempotency-Key` (a UUID, required), stored in `cash_operations.idempotency_key`. A repeat returns the stored operation (`201`), also after the shift closed. A key of another shift is `409 idempotency_key_reused`. A new key on a closed shift is `409 shift_closed`.
- **Sale:** `POST /pos/sales` returns an earlier sale with the same key before it checks the shift, so a repeat after the close still returns the sale.

## Rules

- **Permission:** `pos:shifts` for every route (owner, admin, florist; not courier), see [roles](../identity/roles.md). Session only.
- **Location scope:** `assertLocationAccess`. The list of a florist covers only their stores; `locationId` of another store is `403`.
- **One open shift per store.** Several florists sell in the same shift. `opened_by` and `closed_by` record who opened and closed it (they may differ); every operation records its user.
- **Open:** `openingCash >= 0`. The shift copies `settings.cash_rounding_step` ([Cash rounding](#cash-rounding-pos-07)); `409 cash_rounding_unsupported` (body `cashRoundingStep`) when the fiscal provider cannot register that step. Only an active store the user may access (`404` for a warehouse or an unknown id). The screen pre-fills the counted cash of `lastClosed`.
- **Cash in / out:** `amount > 0`, `reason` 1 to 200 characters. A cash out above the expected cash is `409 insufficient_cash` (body `expectedCash`), so the expected cash never goes below zero.
- **Close:** `countedCash >= 0`, `note` optional, trimmed, 1 to 500 characters when given. Any user with the permission at that store may close. The expected cash is computed under the lock and stored with the counted cash.
- **A forgotten shift stays open.** Nothing closes it; it is closed before a new one is opened.
- **A store deactivated later:** its shifts can still be read, listed and closed by id; `GET /pos/locations/{id}/shift` answers `404`.

## API

Tag `pos`, permission `pos:shifts`, `401` without a session. Money fields are strings of minor units.

| Method | Path                                | What                                                                                                                                                                                               |
| ------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/pos/locations/{locationId}/shift` | `{ current: CashShift or null, lastClosed: { closedAt, countedCash } or null }`; `403`, `404` (not an active store)                                                                                |
| `POST` | `/pos/locations/{locationId}/shift` | body `{ openingCash }` → `201` `CashShift`; `400`, `403`, `404`, `409` (`shift_already_open`, `cash_rounding_unsupported`)                                                                         |
| `POST` | `/pos/shifts/{shiftId}/operations`  | header `Idempotency-Key`; body `{ kind: cash_in or cash_out, amount, reason }` → `201` `CashOperation`; `400`, `403`, `404`, `409` (`shift_closed`, `insufficient_cash`, `idempotency_key_reused`) |
| `POST` | `/pos/shifts/{shiftId}/close`       | body `{ countedCash, note? }` → `200` `CashShift` (closed); `400`, `403`, `404`, `409 shift_closed`                                                                                                |
| `GET`  | `/pos/shifts`                       | query `locationId?`, `state?` (`open` or `closed`), `limit?`, `cursor?` → cursor page of `CashShift`, newest first; omitted `locationId` means every store the user may access                     |
| `GET`  | `/pos/shifts/{shiftId}`             | `CashShift`; `403`, `404`                                                                                                                                                                          |
| `GET`  | `/pos/shifts/{shiftId}/operations`  | query `limit?`, `cursor?` → cursor page of `CashOperation`, newest first; `403`, `404`                                                                                                             |

A counter refund (`POST /orders/{number}/refunds`, [Refunds](../payments/refunds.md)) needs the store's open shift too: `409 shift_not_open`, and a cash refund whose payout (rounded to the shift's step) is above the expected cash is `409 insufficient_cash`, and one that rounds to 0 is `409 cash_rounds_to_zero`.

`POST /pos/sales` ([Quick sale](quick-sale.md#api)) and a handover that takes payment (`POST /pos/pickups/{number}/handover`, [Pickup handover](pickup-handover.md#api)) gain `409 shift_not_open`. A handover of an order paid online needs no shift.

`CashShift`: `id`, `locationId`, `state` (`open` or `closed`), `openedAt`, `openedBy { id, name }`, `openingCash`, `cashRoundingStep` (the step copied at open, null: cash not rounded), `closedAt`, `closedBy`, `countedCash`, `closeNote` (null while open) and `summary { cashPayments { count, amount }, cardPayments { count, amount }, cashRefunds { count, amount }, cardRefunds { count, amount }, cashIn, cashOut, cashPaymentsRounding, cashRefundsRounding, expectedCash, difference }`. `difference` is null while open; `expectedCash` is live while open and the stored value once closed.

`CashOperation`: `id`, `shiftId`, `kind`, `method`, `amount`, `cashRounding` (signed; the drawer moved `amount + cashRounding`, 0 for card, cash in and cash out), `reason`, `orderId`, `orderNumber` (payments and refunds), `refundId` (refunds only), `user { id, name }`, `createdAt`.

## Invariants

Checked by `pnpm db:verify` ([`invariants.ts`](../../../apps/api/src/seed/invariants.ts), list in [seed data](../platform/seed-data.md#invariants-pnpm-dbverify)):

- `pos_payments_have_cash_operation`: every `pos_cash` / `pos_card` payment has exactly one `payment` operation with the same amount, cash rounding, order and method, in a shift of the order's store; every payment operation points at such a payment;
- `cash_operations_inside_shift`: `opened_at <= created_at <= closed_at` (now while open, with the usual clock skew);
- `closed_shift_expected_cash_adds_up`: a closed shift's `expected_cash` = opening + cash payments + cash in - cash out - cash refunds, each cash payment and refund with its rounding;
- `shift_expected_cash_never_negative`: the running expected cash, in time order, never goes below zero (a cash refund counts as money out, payments and refunds with their rounding);
- `cash_rounding_matches_shift_step`: the `cash_rounding` of a payment or refund operation is the amount rounded half up to its shift's step, minus the amount, for cash with a step; 0 for card and for a shift without a step;
- `pos_refunds_have_cash_operation`: every completed refund of a counter payment has exactly one `refund` operation with the same amount, cash rounding and method, in a shift of the order's store, and every refund operation points at such a refund.

A dev database with POS sales made before POS-02 fails the first one: reseed it.

## Cash rounding (POS-07)

Ukraine withdraws its small coins, so a purchase paid in cash is rounded. Since 2025-10-01 (NBU resolution No. 115) the cash total rounds to 50 kopecks (1-24 down to 00, 25-49 up to 50, 51-74 down to 50, 75-99 up to the next hryvnia); before it was 10 kopecks. Both are "round half up to a multiple of the step": `roundCash`, `cashRounding`, `cashRoundingSteps` and `isCashRoundingStep` in [`cash-rounding.ts`](../../../packages/i18n/src/cash-rounding.ts) (`@flower/i18n`). Card payments are never rounded.

- **Step:** the network setting `cashRoundingStep` ([Settings](../platform/settings.md)); each shift copies it when it opens (`cash_shifts.cash_rounding_step`), so one shift (sales, refunds, Z-report, fiscal shift) has one rule. A change of the setting applies from the next shift.
- **Where it applies:** only `pos_cash` payments and cash refunds at the counter, each receipt on its own. Cash in and cash out are counted by hand and never rounded.
- **Exact amount plus a rounding:** `payments.amount` and `refunds.amount` stay exact; the signed `cash_rounding` is stored on the payment or refund, its cash operation and its fiscal document. The drawer moves `amount + cash_rounding`. The summary shows the sums as `cashPaymentsRounding` and `cashRefundsRounding`.
- **Cash due:** the screen computes the total rounded to the shift's step. A sale sends it as `expectedCashDue` ([Quick sale](quick-sale.md#rules)), a handover as `payment.cashDue` ([Pickup handover](pickup-handover.md#rules)); a different value is `409 pos_total_changed` with `total` and `cashDue`. The admin shows the cash due and the rounding.
- **Rounds to zero:** a cash amount that rounds to 0 (under 25 kopecks with step 50) is `409 cash_rounds_to_zero`; the cashier takes the card.
- **Counter refund in cash:** the payout is the refund amount rounded with the open shift's step ([Refunds](../payments/refunds.md#counter-payment)).
- **Fiscal:** the receipt carries the rounding and the step ([Fiscal](../fiscal/README.md)).

## Fiscal shift

While a fiscal provider is enabled (`FISCAL_PROVIDER`), a cash shift is also the fiscal shift of the store's register (FSC-01, [Fiscal](../fiscal/README.md)). `CashShifts` records the fiscal documents through `FiscalDocuments` in its own transactions: `shift_open` with the insert of the shift, `shift_close` (Z-report) in the close, `cash_in` / `cash_out` with a new cash operation (not with a repeated key), a `sale` with every `payment` operation and a `return` with every `refund` operation. No new lock is taken. The online register (FSC-02) has no cash shift: see [Fiscal](../fiscal/README.md#online-register). A shift opened while fiscalization was off stays without documents to its close. The provider is called later by `FiscalRegistrar`, so a down register never stops the counter.

## Decisions

- **One drawer per store.** The simplest model that matches a small shop; the partial unique index enforces it.
- **A counter sale needs an open shift,** for cash and for card, so no payment is outside a shift.
- **pos owns the cash ledger.** `cash_operations` copies each counter payment, so totals need no query on `payments`. A [pickup handover](pickup-handover.md) paid at the counter adds its `payment` operation the same way (POS-05); a counter [refund](../payments/refunds.md#counter-payment) (PAY-03) adds a `refund` operation the same way, through the `CounterRefundDrawer` port that `CashShifts` registers in payments.
- **The difference is derived,** the expected cash is stored at close: the report of a closed shift never changes.
- **Exact payment plus a rounding column, not a rounded payment.** A rounded `payments.amount` would make a paid order look under- or overpaid and break refund limits and the `overpayment` reason. The rounding belongs to the drawer and the receipt, not to the price.
- **The step is fixed per shift,** not read from the settings on each sale: the admin caches the settings, so a change could make the screen and the server disagree in the middle of a shift.
- **The server checks the cash due the screen showed** (`expectedCashDue`), as it checks `expectedTotal`, so the drawer never disagrees with what the cashier asked for.
- **Same permission for open, close and cash movements,** so a florist can run the drawer alone.

## Not done yet

- X-reports. The fiscal shift itself is done: see below.
- Blind close (hiding the expected cash until the count).
- Several drawers per store, a printed shift report.
- Auto-closing forgotten shifts.
- A per-sale choice between the 10 and 50 kopeck rules while the 10 kopeck coin is legal tender (until 2027-01-31): the network picks one step.
