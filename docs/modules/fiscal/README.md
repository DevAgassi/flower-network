---
title: Fiscal
module: fiscal
kind: reference
audience: [developer]
---

# Fiscal

Registration of counter money on a software cash register (PRRO), as Ukrainian law requires. Every cash shift opened while fiscalization is on becomes a fiscal shift: its open, every counter sale and refund, every cash in and out and its close become **fiscal documents**, registered at the provider in order. The provider sits behind the `FiscalProvider` interface; today the only one is a stub that keeps the documents locally.

Roadmap: FSC-01 ([#73](https://github.com/DevAgassi/flower-network/issues/73)) in [ROADMAP.md](../../../ROADMAP.md) · [Journal](journal.md) · Staff: [Fiscal documents](guides/fiscal-documents.md)

## Pieces

| Piece                                                                     | Code                                                                                                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FiscalProvider` interface, `PermanentFiscalError`, topic, token          | [`fiscal-provider.ts`](../../../apps/api/src/fiscal/fiscal-provider.ts)                                                                                      |
| `FiscalProviders` registry, `StubFiscalProvider`                          | [`fiscal-providers.ts`](../../../apps/api/src/fiscal/fiscal-providers.ts), [`stub-fiscal.provider.ts`](../../../apps/api/src/fiscal/stub-fiscal.provider.ts) |
| Table `fiscal_documents`, enums                                           | [`fiscal.schema.ts`](../../../apps/api/src/fiscal/fiscal.schema.ts)                                                                                          |
| Receipt lines: `allocateReceiptLines`                                     | [`receipt-lines.ts`](../../../apps/api/src/fiscal/receipt-lines.ts)                                                                                          |
| `FiscalDocuments`: the API for other modules                              | [`fiscal-documents.service.ts`](../../../apps/api/src/fiscal/fiscal-documents.service.ts)                                                                    |
| `FiscalRegistrar`: outbox consumer `fiscal-registrar`, sweep every minute | [`fiscal-registrar.service.ts`](../../../apps/api/src/fiscal/fiscal-registrar.service.ts)                                                                    |
| `GET /fiscal/documents`, `GET /fiscal/documents/{id}`                     | [`fiscal.controller.ts`](../../../apps/api/src/fiscal/fiscal.controller.ts)                                                                                  |

## How it fits together

```mermaid
sequenceDiagram
  participant POS as pos CashShifts
  participant F as FiscalDocuments
  participant DB as PostgreSQL
  participant R as FiscalRegistrar
  participant P as FiscalProvider

  POS->>F: record a document in the transaction of the cash change
  F->>DB: insert fiscal_documents pending and outbox fiscal.document.recorded
  DB-->>R: the relay delivers the message, key = store
  R->>DB: try the store's advisory lock, oldest pending document FOR UPDATE
  R->>P: register, document id = idempotency key
  P-->>R: fiscal number, provider ref, receipt URL
  R->>DB: registered, then the next document
```

## Documents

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

### Receipt lines

The lines follow the money. [`allocateReceiptLines`](../../../apps/api/src/fiscal/receipt-lines.ts) shares the receipt amount over the order's lines (goods, then delivery) in proportion to what each cost the customer, by largest remainder: the amounts add up to the receipt amount exactly and each is within one minor unit of its exact share. A sale of the whole order therefore shows the order's real line totals, and order-level discounts are spread the same way as in the [returned value](../payments/refunds.md#returned-value).

- The sources come from the orders module on the caller's transaction (the order of a quick sale is created in it): every order line (`quantity` = pieces, value = line total) and every shipment (one `shipping` line, value = its total).
- A refund with reason `return` uses only the pieces of its return authorization: `k` of a line's `qty` pieces are worth `total × k / qty`, kept as a fraction until the allocation.
- A free item stays on the receipt with amount 0; a free delivery is dropped.
- The delivery line is worth what the shipment cost after its own adjustments (a free-delivery promotion makes it 0).
- Money over lines that are all free (an order-level surcharge) is shared equally between the item lines, so a sale never fails on its receipt.
- Other refund reasons (`order_cancelled`, `overpayment`, `compensation`) use the whole order's lines.

## The `fiscal_documents` table

| Column                                                          | Meaning                                                                    |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `id`                                                            | UUIDv7; the idempotency key at the provider                                |
| `seq`                                                           | identity; registration order within a store                                |
| `location_id`, `cash_shift_id`                                  | the store (register) and the cash shift                                    |
| `kind`                                                          | enum `fiscal_document_kind`                                                |
| `state`                                                         | enum `fiscal_document_state`: `pending`, `registered`, `failed`            |
| `provider`                                                      | `FiscalProvider.name` that registers it                                    |
| `method`                                                        | `cash` / `card`, receipts only                                             |
| `amount`                                                        | `bigint` minor units; null for shift documents                             |
| `payload`                                                       | jsonb snapshot: `openingCash`, `orderNumber`, `lines` (amounts as strings) |
| `order_id`, `payment_id`, `refund_id`, `cash_operation_id`      | links, by kind (CHECK `fiscal_documents_links`)                            |
| `related_document_id`                                           | a return's sale document (same `payment_id`), null when the sale has none  |
| `user_id`                                                       | who made the operation: the cashier                                        |
| `attempts`, `last_error`, `next_attempt_at`                     | failed attempts, the last error (500 characters), the backoff              |
| `fiscal_number`, `provider_ref`, `receipt_url`, `registered_at` | what the provider answered                                                 |

Constraints: registered exactly when `registered_at`, `fiscal_number` and `provider_ref` are set; `failed` has a `last_error`; `amount > 0` for receipts and service receipts, null for shifts; `method` exactly for receipts. Unique: one `shift_open` and one `shift_close` per cash shift, one `sale` per payment, one document per refund and per cash operation. Partial indexes serve the queue (`location_id, seq` where pending) and the sweep (`next_attempt_at` where pending).

## Registration

`FiscalRegistrar` registers a store's documents **one at a time in `seq` order**, so a receipt never reaches the register before its shift is open, and the Z-report is always last.

- **One step = one transaction:** `pg_try_advisory_xact_lock` on the store (taken by another registrar → `busy`), the oldest pending document `FOR UPDATE`, the provider call, the outcome. The call is inside the transaction on purpose: the lock must cover it, or two registrars could send the same document. Up to 100 steps per run.
- **Why `seq` order is enough:** close, cash in / out and a counter refund lock the cash shift `FOR UPDATE`, so they wait for every sale in flight, and the shift open commits before any sale. A document's `seq` is therefore taken after every document it must follow has committed. Two sales may commit out of `seq` order; their order does not matter.
- **Lost answers:** if the provider registered the document but the outcome could not be stored, the document stays `pending` and is sent again with the same id; the provider answers with the first registration (its contract).
- **Wake-ups:** the outbox message of each recorded document (key = the store; `busy` is rethrown so the message is retried), and a sweep every minute (`fiscal-registration-sweep`, only where the outbox relay runs) for retries that are due and messages the relay gave up on.

**Errors.**

| Error                                                       | Result                                                                                                                       |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `PermanentFiscalError` (the provider rejects the document)  | `failed`; the next document of the store is registered                                                                       |
| A stored document that does not match its kind (a bug)      | `failed` with `Invalid document: …`                                                                                          |
| Anything else: network, timeout (15 s guard), provider down | stays `pending`, `attempts` + 1, `last_error`, next attempt after 30 s doubling to 10 min; later documents of the store wait |
| The document's provider is no longer enabled                | treated as transient: the store's queue waits until it is back                                                               |
| A database error while preparing                            | the step rolls back and is not counted                                                                                       |

There is no last attempt: a fiscal document must be registered eventually, and a document dropped automatically would be worse than a late one (the same reason pending refunds are never failed by the app). Change the provider only after the stores' queues are empty.

**Metric.** `fiscal_documents_registrations_total{provider,kind,result}`, `result` one of `registered`, `retry`, `failed` ([observability](../platform/observability.md)).

## Providers

`FISCAL_PROVIDER` ([configuration](../platform/configuration.md)): `none` or `stub`. Default `stub` outside production, `none` in production; `stub` in production is refused at startup (its numbers look like fiscal numbers but are not). `none` records nothing and the counter works as before.

`FiscalProvider.register(document)` gets a discriminated input (`shift_open` with the opening cash, `shift_close`, `cash_in` / `cash_out` with the amount, `sale` / `return` with method, amount, order number, lines and, for a return, the provider's reference of its sale), plus the cashier, the time of the operation and the network currency. It must be idempotent by `documentId`, answer within 10 s, throw `PermanentFiscalError` only when retrying cannot help, and keep keys and personal data out of its error messages.

`StubFiscalProvider` (`stub`) registers everything at once: `fiscal_number` = `STUB-<document id>`, `provider_ref` = the document id, no receipt URL. The `fiscal_documents` row is the stored receipt.

## API

Tag `fiscal`, permission `fiscal:read` (owner, admin, florist; not courier), session only. Money fields are strings of minor units.

| Method | Path                     | What                                                                                                                                                                                              |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/fiscal/documents`      | query `locationId?`, `cashShiftId?`, `orderId?`, `state?`, `kind?`, `limit?`, `cursor?` → cursor page, newest first; without `locationId` the user's stores; another store's `locationId` → `403` |
| `GET`  | `/fiscal/documents/{id}` | the document with `openingCash` and `lines`; `403` for another store, `404`                                                                                                                       |

## Invariants

Checked by `pnpm db:verify` ([seed data](../platform/seed-data.md#invariants-pnpm-dbverify)): `fiscal_shift_documents_complete`, `fiscal_documents_same_store`, `fiscal_shift_registered_in_order`, `fiscal_receipt_lines_add_up`, `fiscal_return_related_sale`.

## Decisions (FSC-01)

- **The counter only.** Online card payments need an online register with its own shifts and an emailed receipt: FSC-02. A real provider and everything provider-specific: FSC-03.
- **Asynchronous, through the outbox.** A slow or down provider never stops a sale; the document is registered seconds later.
- **Ordered per store, not per document.** A per-document handler could send a sale before its shift open after a retry; the queue keeps the register's order.
- **Never auto-fail on transient errors.**
- **The receipt follows the money,** shared over the order's lines, so sales and returns of one order add up per line.

## Not done yet

- Receipts of online payments and their email (FSC-02).
- A real PRRO provider (FSC-03): registers and cashiers per store, tax codes, the 24-hour shift limit, offline mode, a printed or QR receipt on the POS, X-reports, manual retry of `failed` documents.
