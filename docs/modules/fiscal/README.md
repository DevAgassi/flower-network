---
title: Fiscal
module: fiscal
kind: reference
audience: [developer]
---

# Fiscal

Registration of money on a software cash register (PRRO), as Ukrainian law requires. Two kinds of register: the **counter** register of each store and one **online** register for the whole network.

- **Counter** (FSC-01): every cash shift opened while fiscalization is on becomes a fiscal shift: its open, every counter sale and refund, every cash in and out and its close become **fiscal documents**.
- **Online** (FSC-02): every completed online card payment and every completed online refund becomes a receipt of the online register, with an emailed copy for the customer. The register has no cash drawer, so the app opens and closes its fiscal shifts itself ([Online register](#online-register)).

Documents are registered at the provider in order. The provider sits behind the `FiscalProvider` interface. Two exist: `stub`, which keeps the documents locally (development and tests), and `checkbox`, the real PRRO provider (FSC-03).

Roadmap: FSC-01 ([#73](https://github.com/DevAgassi/flower-network/issues/73)), FSC-02 ([#209](https://github.com/DevAgassi/flower-network/issues/209)), FSC-03 ([#210](https://github.com/DevAgassi/flower-network/issues/210)) in [ROADMAP.md](../../../ROADMAP.md) · [Journal](journal.md) · Staff: [Fiscal documents](guides/fiscal-documents.md) · Owner: [Connect Checkbox](guides/connecting-checkbox.md)

## Pieces

| Piece                                                                           | Code                                                                                                                                                         |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FiscalProvider` interface, `PermanentFiscalError`, topic, token                | [`fiscal-provider.ts`](../../../apps/api/src/fiscal/fiscal-provider.ts)                                                                                      |
| `FiscalProviders` registry, `StubFiscalProvider`                                | [`fiscal-providers.ts`](../../../apps/api/src/fiscal/fiscal-providers.ts), [`stub-fiscal.provider.ts`](../../../apps/api/src/fiscal/stub-fiscal.provider.ts) |
| Tables `fiscal_documents`, `fiscal_online_shifts`, enums                        | [`fiscal.schema.ts`](../../../apps/api/src/fiscal/fiscal.schema.ts)                                                                                          |
| Receipt lines: `allocateReceiptLines`                                           | [`receipt-lines.ts`](../../../apps/api/src/fiscal/receipt-lines.ts)                                                                                          |
| `FiscalDocuments`: the API for other modules                                    | [`fiscal-documents.service.ts`](../../../apps/api/src/fiscal/fiscal-documents.service.ts)                                                                    |
| `FiscalRegistrar`: outbox consumer `fiscal-registrar`, sweep every minute       | [`fiscal-registrar.service.ts`](../../../apps/api/src/fiscal/fiscal-registrar.service.ts)                                                                    |
| `OnlineShiftCloser`: cron `fiscal-online-shift-close`                           | [`online-shift-closer.service.ts`](../../../apps/api/src/fiscal/online-shift-closer.service.ts)                                                              |
| `CheckboxFiscalProvider`, `CheckboxPendingError`, register key, auto-close time | [`checkbox.provider.ts`](../../../apps/api/src/fiscal/checkbox/checkbox.provider.ts)                                                                         |
| `CheckboxApi` port, `CheckboxRejectedError`                                     | [`checkbox-api.ts`](../../../apps/api/src/fiscal/checkbox/checkbox-api.ts)                                                                                   |
| `CheckboxClient`: HTTP, sign-in, token per register                             | [`checkbox-client.ts`](../../../apps/api/src/fiscal/checkbox/checkbox-client.ts)                                                                             |
| Receipt bodies and the line mapping (`toCheckboxGoods`)                         | [`checkbox-receipt.ts`](../../../apps/api/src/fiscal/checkbox/checkbox-receipt.ts)                                                                           |
| `CheckboxStartupCheck`: currency and stores without a register                  | [`checkbox-startup-check.ts`](../../../apps/api/src/fiscal/checkbox/checkbox-startup-check.ts)                                                               |
| `GET /fiscal/documents`, `GET /fiscal/documents/{id}`                           | [`fiscal.controller.ts`](../../../apps/api/src/fiscal/fiscal.controller.ts)                                                                                  |

## How it fits together

```mermaid
sequenceDiagram
  participant POS as pos CashShifts or payments
  participant F as FiscalDocuments
  participant DB as PostgreSQL
  participant R as FiscalRegistrar
  participant P as FiscalProvider
  participant N as Notifications

  POS->>F: record a document in the transaction of the money change
  F->>DB: insert fiscal_documents pending and outbox fiscal.document.recorded
  DB-->>R: the relay delivers the message, key = store or online
  R->>DB: try the queue's advisory lock, oldest pending document FOR NO KEY UPDATE
  R->>P: register, document id = idempotency key
  P-->>R: fiscal number, provider ref, receipt URL
  R->>N: online receipt only, enqueue the receipt email in the same transaction
  R->>DB: registered, then the next document
```

## Documents

### Counter

One counter = one register: a store's cash drawer is one fiscal register, and its fiscal shift follows the cash shift ([Cash shifts](../pos/cash-shifts.md)).

| Counter event                                              | Kind                  | Content                                                  |
| ---------------------------------------------------------- | --------------------- | -------------------------------------------------------- |
| Cash shift opened                                          | `shift_open`          | opening cash (`payload.openingCash`)                     |
| Counter payment: quick sale, pickup handover paid in store | `sale`                | method `cash` / `card`, amount, order number, lines      |
| Counter refund                                             | `return`              | the same, plus the sale document of the refunded payment |
| Cash in, cash out                                          | `cash_in`, `cash_out` | amount (service receipts)                                |
| Cash shift closed                                          | `shift_close`         | the Z-report                                             |

`pos` records them through `FiscalDocuments` in the same transaction as the `cash_shifts` / `cash_operations` change, so a document exists exactly when its operation does. A repeated cash in / out key records nothing new.

**A shift is fiscal or not from its open.** `openShift` records `shift_open` only while a provider is enabled. Every later document of the shift is recorded only when its `shift_open` exists, and takes the store and the provider from it: a shift opened with fiscalization off stays without documents, and a fiscal shift stays on the provider it opened with even if the configuration changes.

### Online

| Online event                          | Kind          | Content                                                  |
| ------------------------------------- | ------------- | -------------------------------------------------------- |
| First receipt with no open shift      | `shift_open`  | no opening cash                                          |
| Online payment completed              | `sale`        | method `card`, the payment amount, order number, lines   |
| Online refund completed               | `return`      | the same, plus the sale document of the refunded payment |
| Business day ended or 23 hours passed | `shift_close` | the Z-report                                             |

There is no `cash_in` / `cash_out` online. A receipt keeps the order's store in `location_id` (lists, access); the shift documents have none. `payments` records them through `FiscalDocuments.recordOnlineReceipt` in the same transaction as the completion: `PaymentsService.settleIn` for a payment (also a late completion after `failed`), `RefundsService.settleIn` for a refund (the provider's answer or a person's `resolve`). Only provider payments and refunds (not the counter provider) record one, so counter money never reaches the online register. A repeated webhook records nothing new. A refund for a return lists the returned pieces, any other refund the order.

### Receipt lines

The lines follow the money. [`allocateReceiptLines`](../../../apps/api/src/fiscal/receipt-lines.ts) shares the receipt amount over the order's lines (goods, then delivery) in proportion to what each cost the customer, by largest remainder: the amounts add up to the receipt amount exactly and each is within one minor unit of its exact share. A sale of the whole order therefore shows the order's real line totals, and order-level discounts are spread the same way as in the [returned value](../payments/refunds.md#returned-value).

- The sources come from the orders module on the caller's transaction (the order of a quick sale is created in it): every order line (`quantity` = pieces, value = line total) and every shipment (one `shipping` line, value = its total).
- A refund with reason `return` uses only the pieces of its return authorization: `k` of a line's `qty` pieces are worth `total × k / qty`, kept as a fraction until the allocation.
- A free item stays on the receipt with amount 0; a free delivery is dropped.
- The delivery line is worth what the shipment cost after its own adjustments (a free-delivery promotion makes it 0).
- Money over lines that are all free (an order-level surcharge) is shared equally between the item lines, so a sale never fails on its receipt.
- Other refund reasons (`order_cancelled`, `overpayment`, `compensation`) use the whole order's lines.

## The `fiscal_documents` table

| Column                                                          | Meaning                                                                                                                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                            | UUIDv7; the idempotency key at the provider                                                                                                                                             |
| `seq`                                                           | identity; registration order within a register                                                                                                                                          |
| `register`                                                      | enum `fiscal_register`: `counter`, `online` (default `counter`)                                                                                                                         |
| `location_id`, `cash_shift_id`                                  | counter: the store and the cash shift; online: see below                                                                                                                                |
| `online_shift_id`                                               | online documents: the row of `fiscal_online_shifts`                                                                                                                                     |
| `kind`                                                          | enum `fiscal_document_kind`                                                                                                                                                             |
| `state`                                                         | enum `fiscal_document_state`: `pending`, `registered`, `failed`                                                                                                                         |
| `provider`                                                      | `FiscalProvider.name` that registers it                                                                                                                                                 |
| `method`                                                        | `cash` / `card`, receipts only                                                                                                                                                          |
| `amount`                                                        | `bigint` minor units; null for shift documents                                                                                                                                          |
| `cash_rounding`                                                 | signed `bigint`, default 0: the counter cash rounding of a `sale` / `return` (POS-07); the drawer moved `amount + cash_rounding`                                                        |
| `payload`                                                       | jsonb snapshot: `openingCash`, `orderNumber`, `lines` (amounts as strings), `cashRoundingStep` (a cash receipt of a shift with a step), online receipts `paymentProvider`, `paymentRef` |
| `order_id`, `payment_id`, `refund_id`, `cash_operation_id`      | links, by kind (CHECK `fiscal_documents_links`)                                                                                                                                         |
| `related_document_id`                                           | a return's sale document (same `payment_id`), null when the sale has none                                                                                                               |
| `user_id`                                                       | counter: the cashier. Online: who refunded, null when the system acted                                                                                                                  |
| `attempts`, `last_error`, `next_attempt_at`                     | failed attempts, the last error (500 characters), the backoff                                                                                                                           |
| `fiscal_number`, `provider_ref`, `receipt_url`, `registered_at` | what the provider answered                                                                                                                                                              |

Online documents: `location_id`, `cash_shift_id` and `user_id` are nullable for them only. An online receipt has its order's store in `location_id`; `shift_open` and `shift_close` have none. `cash_shift_id` and `cash_operation_id` are null online. The CHECK `fiscal_documents_register` demands the store, the cash shift and the user from a counter document and no online shift; online it demands an online shift, no cash shift, no cash operation, only the kinds `shift_open`, `sale`, `return`, `shift_close`, and a missing store exactly on the two shift documents.

Constraints: CHECK `fiscal_documents_cash_rounding`: `cash_rounding = 0` unless the document is a cash `sale` or `return`; registered exactly when `registered_at`, `fiscal_number` and `provider_ref` are set; `failed` has a `last_error`; `amount > 0` for receipts and service receipts, null for shifts; `method` exactly for receipts. Unique: one `shift_open` and one `shift_close` per cash shift and per online shift, one `sale` per payment, one document per refund and per cash operation. Partial indexes serve the counter queue (`location_id, seq` where pending and counter), the online queue (`seq` where pending and online) and the sweep (`next_attempt_at` where pending).

## Registration

`FiscalRegistrar` registers the documents of a **queue** one at a time in `seq` order, so a receipt never reaches the register before its shift is open, and the Z-report is always last. There is one queue per store's counter and one for the online register; queues are independent.

- **One step = one transaction:** `pg_try_advisory_xact_lock` on the queue (`fiscal:<store id>`, or `fiscal:online`; taken by another registrar → `busy`), the oldest pending document `FOR NO KEY UPDATE`, the provider call, the outcome. The call is inside the transaction on purpose: the lock must cover it, or two registrars could send the same document. Up to 100 steps per run.
- **Why not `FOR UPDATE`:** a refund can settle while its sale is still at the provider. The return document points at the sale (`related_document_id`), and that foreign key check would wait for a `FOR UPDATE` lock while the refund holds the order row, which the receipt email needs: a deadlock (#218).
- **Why `seq` order is enough:** close, cash in / out and a counter refund lock the cash shift `FOR UPDATE`, so they wait for every sale in flight, and the shift open commits before any sale. A document's `seq` is therefore taken after every document it must follow has committed. Two sales may commit out of `seq` order; their order does not matter.
- **Online queue:** receipts hold the open online shift `FOR SHARE` and its close takes it `FOR UPDATE`, which gives the same guarantee ([Online register](#online-register)).
- **Lost answers:** if the provider registered the document but the outcome could not be stored, the document stays `pending` and is sent again with the same id; the provider answers with the first registration (its contract).
- **Wake-ups:** the outbox message of each recorded document (key = the store id, or `online`; `busy` is rethrown so the message is retried; an old message without `register` is a counter message), and a sweep every minute (`fiscal-registration-sweep`, only where the outbox relay runs) for retries that are due and messages the relay gave up on.

**Errors.**

| Error                                                       | Result                                                                                                                       |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `PermanentFiscalError` (the provider rejects the document)  | `failed`; the next document of the queue is registered                                                                       |
| A stored document that does not match its kind (a bug)      | `failed` with `Invalid document: …`                                                                                          |
| Anything else: network, timeout (15 s guard), provider down | stays `pending`, `attempts` + 1, `last_error`, next attempt after 30 s doubling to 10 min; later documents of the queue wait |
| The document's provider is no longer enabled                | treated as transient: the queue waits until it is back                                                                       |
| A database error while preparing                            | the step rolls back and is not counted                                                                                       |

There is no last attempt: a fiscal document must be registered eventually, and a document dropped automatically would be worse than a late one (the same reason pending refunds are never failed by the app). Change the provider only after the queues are empty.

**Receipt email.** When an online `sale` or `return` is registered, the registrar enqueues the receipt email in the same step transaction through `OrderNotifier.fiscalReceipt`: template `order.fiscal_receipt` (sale) or `order.fiscal_return_receipt` (return), to the order's contact email in the order's locale, dedupe key `fiscal:<documentId>`. It carries the fiscal number, the time, the lines, the total, the provider's receipt link when there is one and the order link. No contact email, no mail. Counter receipts send none. See [Notifications](../notifications/README.md#fiscal-receipt-emails).

**Metric.** `fiscal_documents_registrations_total{provider,register,kind,result}`, `register` `counter` or `online`, `result` one of `registered`, `retry`, `failed` ([observability](../platform/observability.md)).

## Online register

One software cash register for the whole network, next to the counter registers. Its fiscal shifts live in the table `fiscal_online_shifts`: `provider`, `business_day` (the network time zone date of the open), `opened_at`, `closed_at`. At most one is open: a unique partial index.

- **Lazy open.** The first online receipt with no open shift opens one and records its `shift_open` in the same transaction, so every receipt of the shift has a higher `seq`. Two receipts opening at once meet on the unique index: the second inserts nothing and uses the first one's shift.
- **Stale shift.** A shift is stale when its business day in the network time zone has ended or it has been open 23 hours (`ONLINE_SHIFT_MAX_HOURS`), so it never reaches the 24-hour limit of a PRRO shift. A stale shift is closed with its `shift_close` by two paths: the cron `fiscal-online-shift-close` (`OnlineShiftCloser`, every minute, only where the outbox relay runs) and the next receipt, so a stopped cron cannot break the limit. The receipt path closes it before taking its share lock, because two receipts upgrading their locks would deadlock.
- **Locks.** A receipt locks the open shift `FOR SHARE`, a close locks it `FOR UPDATE`: a close waits for the receipts in flight, and a receipt never gets a `seq` after its shift's `shift_close`. Lock order: payment (or refund), order, online shift.
- **Provider per shift.** A shift keeps the provider it opened with, like a cash shift.
- **`FISCAL_PROVIDER=none`** records nothing online either, and opens no shift.
- **A payment completed before fiscalization** has no sale document; the return of its refund has no related document.
- **Cashier.** The provider input has none online: the online register signs with its own.

## Providers

`FISCAL_PROVIDER` ([configuration](../platform/configuration.md)): `none`, `stub` or `checkbox`. Default `stub` outside production, `none` in production; `stub` in production is refused at startup (its numbers look like fiscal numbers but are not). `none` records nothing and the counter works as before.

`FiscalProvider.register(document)` gets a discriminated input (`shift_open` with the opening cash, `shift_close`, `cash_in` / `cash_out` with the amount, `sale` / `return` with method, amount, order number, lines and, for a return, the provider's reference of its sale), plus the register (`counter` with its `locationId`, or `online` with none), `shiftId` (the cash shift or the online shift), the cashier (null online), the time of the operation and the network currency. Online receipts also carry `paymentProvider` and `paymentRef`, the payment provider and its reference of the payment or refund; both are null at the counter. It must be idempotent by `documentId`, answer within 10 s, throw `PermanentFiscalError` only when retrying cannot help, and keep keys and personal data out of its error messages.

`FiscalProvider.covers(register)` tells whether the provider serves a register. `FiscalProviders.current(register)` returns the provider only when it covers that register, so the recorders (`pos` for a store, `payments` for online) record nothing for an uncovered one: it is not fiscalized, exactly like `none`.

`StubFiscalProvider` (`stub`) covers every register and registers everything at once: `fiscal_number` = `STUB-<document id>`, `provider_ref` = the document id, no receipt URL. The `fiscal_documents` row is the stored receipt.

### Checkbox

`CheckboxFiscalProvider` (`checkbox`, [checkbox.ua](https://checkbox.ua)). Nothing outside `apps/api/src/fiscal/checkbox/` knows the Checkbox API. Connecting it: [guide](guides/connecting-checkbox.md).

- **Registers.** `CHECKBOX_REGISTERS` maps a register key to a Checkbox register's licence key and its cashier's credentials (PIN code, or login and password). The key is the store id for a store's counter, or `online` for the online register. Checkbox allows one active shift per cashier, so every register has its own cashier (a signing key stored on the Checkbox server).
- **A store without an entry is not fiscalized** (`covers` is false): its cash shifts record no documents. `online` is required when online payment is on (config error otherwise).
- **Cashier name.** The person at the till goes to `cashier_name`; the online register prints its own cashier's name.

Documents become Checkbox calls:

- `shift_open`: close an orphan shift still active at the register (its own Z-report), open a shift and wait until `OPENED`; opening cash above 0 adds a service receipt (cash in) with an id derived from the document.
- `sale`, `return`: a sell receipt with `id` = the document id. A return has `is_return` goods and `related_receipt_id` = the Checkbox id of its sale. Payment `CASH` or `CASHLESS`; online it is labelled "Інтернет еквайринг", a card at the counter "Картка".
- Cash rounding (POS-07): a cash `sale` / `return` of a shift with step 10 or 50 sends `rounding_mode` `ROUND_10` / `ROUND_50` (`roundingModeOf`) and a `CASH` payment `value` of `amount + cash_rounding`, so the payment differs from the goods sum by the rounding. Any other step has no Checkbox mode: `FiscalProvider.supportsCashRoundingStep` is false, so opening a shift with it is `409 cash_rounding_unsupported` ([Cash shifts](../pos/cash-shifts.md#cash-rounding-pos-07)), and a document that exists with such a step fails permanently. Card receipts are never rounded.
- `cash_in`, `cash_out`: a service receipt with `id` = the document id, the amount negative for cash out.
- `shift_close`: close the register's active shift, wait until `CLOSED`; the fiscal number is the Z-report's fiscal code. No active shift (closed already) answers with the last closed shift's Z-report; a register that never had a shift is a permanent error ("No shift to close").

Rules:

- **Read before write.** A receipt is looked up by its id first and created only when missing; a shift open checks the shift with its id and the register's active shift first. A lost answer is therefore repaired by the next attempt without a second receipt or shift.
- **Polling.** Checkbox signs and delivers shifts and receipts in the background. The provider reads the status every 500 ms until `OPENED` / `CLOSED` / `DONE` within a 9 s budget (the contract says 10 s); out of budget it throws `CheckboxPendingError`, a transient error, and the registrar's retry finds the object by its id.
- **24-hour limit.** Every shift is opened with `auto_close_at` = open + 23 h 30 min (`CHECKBOX_AUTO_CLOSE_MS`), so Checkbox closes a forgotten shift with a Z-report before the legal 24 hours. A receipt that finds no active shift opens a **continuation shift**; the cash shift's `shift_close` closes whatever is active. The Checkbox shift therefore follows the register, not exactly our shift.
- **Orphan shift.** A shift still active when the next `shift_open` arrives (its close failed) is closed first, with its own Z-report, and a warning is logged.
- **Fiscal number of a `shift_open`** = the Checkbox shift serial number; `provider_ref` = the Checkbox shift id.
- **Lines.** Checkbox wants a price per piece in kopecks. A line whose amount does not divide by its quantity is split into two goods of the same name at `p` and `p + 1`, so the receipt adds up exactly. When the amount is below the quantity (`p` = 0) the line is one "set": one good at the whole amount, its name ending in the number of pieces. Lines worth 0 are left out (Checkbox refuses a zero price). A receipt whose goods do not add up to the document amount is never sent (a bug, not a Checkbox error).
- **Texts.** Tax codes come from `CHECKBOX_TAX_CODES` (none for a non-VAT payer). Delivery is a good named "Доставка"; the footer is "Замовлення <order number>". Receipt texts are Ukrainian, as the law requires.
- **Receipt link.** `receiptUrl` = the receipt's `tax_url` (the tax service's check page); the FSC-02 email shows it.
- **Errors.** Permanent (the document is `failed`, the queue goes on): `422` from Checkbox, a receipt in `ERROR`, `CANCELLATION` or `CANCELLED`, and "No shift to close". Everything else is transient and the queue waits: network, `5xx`, `429`, wrong credentials, a still-processing receipt or shift, and a **refused shift open** (shifts are the register's state; the queue must wait until they work). A register removed from the configuration after its documents were recorded is transient too. An expired token is renewed once per call. Messages never carry tokens, keys, PINs, passwords or request bodies.
- **Startup.** `CheckboxStartupCheck` stops the app when the network currency is not UAH (Checkbox registers UAH only) and logs a warning naming active stores without a register (`LocationsService.activeStoreNames`, which is why `fiscal` imports `locations`).

## API

Tag `fiscal`, permission `fiscal:read` (owner, admin, florist; not courier), session only. Money fields are strings of minor units. A document shows its `register` and its `cashShiftId` or `onlineShiftId`; `locationId` and `user` can be null. Documents without a store (online `shift_open` and `shift_close`) are listed and readable only by users with access to all stores; a florist sees the online receipts of their store.

| Method | Path                     | What                                                                                                                                                                                                                             |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/fiscal/documents`      | query `locationId?`, `cashShiftId?`, `onlineShiftId?`, `register?`, `orderId?`, `state?`, `kind?`, `limit?`, `cursor?` → cursor page, newest first; without `locationId` the user's stores; another store's `locationId` → `403` |
| `GET`  | `/fiscal/documents/{id}` | the document with `openingCash`, `lines`, `paymentProvider`, `paymentRef`; `403` for another store or an online shift document without all-stores access, `404`                                                                  |

## Invariants

Checked by `pnpm db:verify` ([seed data](../platform/seed-data.md#invariants-pnpm-dbverify)): `fiscal_shift_documents_complete`, `fiscal_documents_same_store`, `fiscal_shift_registered_in_order`, `fiscal_receipt_lines_add_up`, `fiscal_return_related_sale`. FSC-02 extends them to the online register (one `shift_open`, a `shift_close` exactly for a closed shift, the store of an online receipt is its order's, registration order within an online shift, lines add up, related sale) and adds `fiscal_online_one_open_shift` (at most one open online shift) and `fiscal_online_receipt_matches_money` (every online sale belongs to a completed provider payment with its amount, every online return to a completed refund of that payment with its amount).

## Decisions (FSC-01)

- **The counter only.** Online card payments need an online register with its own shifts and an emailed receipt: FSC-02. A real provider and everything provider-specific: FSC-03.
- **Asynchronous, through the outbox.** A slow or down provider never stops a sale; the document is registered seconds later.
- **Ordered per store, not per document.** A per-document handler could send a sale before its shift open after a retry; the queue keeps the register's order.
- **Never auto-fail on transient errors.**
- **The receipt follows the money,** shared over the order's lines, so sales and returns of one order add up per line.

## Decisions (FSC-02)

- **One online register for the network,** not one per store: online money reaches one merchant account through one payment provider configuration, and a register costs a licence at a real provider. A per-store online register can come with a real provider.
- **In the transaction of the money change,** like the counter: a receipt exists exactly when the completed payment or refund does; registration stays asynchronous, so a slow provider never stops a webhook.
- **Lazy open, daily close.** No empty shifts; a shift never spans two business days and never reaches the 24-hour limit. The receipt path closes a stale shift too.
- **Our own email,** not the provider's delivery: one notification channel, no personal data sent to the fiscal provider, and it works with the stub, which has no receipt URL.
- **`none` records nothing online,** as at the counter.

## Decisions (POS-07)

- **The receipt carries the rounding.** A cash `sale` / `return` stores `cash_rounding` and the shift's step in its payload; the stub accepts any step (`supportsCashRoundingStep` is always true) and keeps them on the document, Checkbox supports 10 and 50 only.
- **Refuse at shift open, not at receipt time,** so a shift never starts that could not be registered.

## Decisions (FSC-03)

- **Credentials in the environment, not in the database.** Licence keys and cashier passwords are secrets like the payment provider keys: out of the database, its backups and the admin, no encryption key to manage. A new register is a contract with Checkbox anyway, so a config change with a restart is acceptable. The store id is a stable key.
- **One cashier per register,** because Checkbox allows one active shift per cashier.
- **The Checkbox shift follows the register,** not our shift 1:1: a continuation shift after an auto-close keeps sales legal when a till stays open past 24 hours.
- **Our own receipt email stays** (FSC-02): no customer email goes to Checkbox.
- **UAH only,** checked at startup.
- **Tested against a fake server.** Unit tests for the mapping and flows; e2e against a local fake Checkbox server that keeps state and can lose answers or fail on request. A live run against the Checkbox test environment is pending a test account.

## Not done yet

- Offline mode of the PRRO (offline fiscal codes), X-reports, a printed or QR receipt on the POS, manual retry of `failed` documents.
- A per-store online register, Checkbox's own email or SMS delivery of receipts, editing register credentials in the admin.
- Comparing Checkbox's own `round_sum` with our rounding on a live account (needs the test account; our rule matches Checkbox's documented modes).
- A live run against the Checkbox test environment (needs a test account).
- A receipt link on the storefront order page.
- Emailing counter receipts.
