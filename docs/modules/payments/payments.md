---
title: Payments
module: payments
kind: reference
audience: [developer]
---

# Payments

The payment model, the provider interface and the online payment flow. Overview: [Payments module](README.md).

## Two "methods"

Do not mix them up:

| Column                  | Values                                | Meaning                                  |
| ----------------------- | ------------------------------------- | ---------------------------------------- |
| `orders.payment_method` | `online`, `in_store`                  | what the customer chose at checkout      |
| `payments.method`       | `online_card`, `pos_cash`, `pos_card` | how one payment record was actually made |

`in_store` is only for pickup: a courier order must be paid online, because the recipient is usually not the buyer. `online_card` payments are made by a provider; `pos_cash` and `pos_card` are [counter payments](#counter-payments) (POS-01); the [pickup handover](../pos/pickup-handover.md) (POS-05) takes `in_store` payments with them.

## The `payments` table

Code: [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts).

| Column                                    | Meaning                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| `id`                                      | UUIDv7                                                                                   |
| `order_id`                                | FK `orders`                                                                              |
| `method`                                  | enum `payment_method`                                                                    |
| `provider`                                | `PaymentProvider.name` of the provider that took it (`fake`, `liqpay`)                   |
| `amount`                                  | `bigint` minor units of the network currency; what the attempt asked for                 |
| `cash_rounding`                           | signed `bigint`, default 0; rounding of a counter cash payment (POS-07), see below       |
| `state`                                   | enum `payment_state`: `pending` until the provider answers, then `completed` or `failed` |
| `provider_ref?`                           | the provider's id of the payment; null until it answers                                  |
| `redirect_url?`                           | where the customer finishes a redirect payment                                           |
| `public_metadata`, `private_metadata`     | jsonb, default `{}`                                                                      |
| `settled_at?`, `created_at`, `updated_at` | when the outcome was recorded; row times                                                 |

Constraints and indexes:

- `payments_one_pending_per_order`: unique on `order_id` where `state = 'pending'`. A second "Pay" click gets the same payment instead of a second provider session, so the customer is not charged twice.
- `payments_provider_ref_unique`: unique on `(provider, provider_ref)` where `provider_ref` is not null.
- `payments_amount`: `amount > 0`.
- `payments_settled`: `(state = 'pending') = (settled_at is null)`.
- `payments_cash_rounding`: `cash_rounding = 0` unless `method = 'pos_cash'`.
- `payments_order_id_idx` on `order_id`.

A settled payment is never changed again. Refunds are separate rows ([Refunds](refunds.md)). Any payment locks the network currency (`MoneySourceRegistry`, source `payments`).

## `PaymentProvider`

Code: [`payment-provider.ts`](../../../apps/api/src/payments/payment-provider.ts). Every provider sits behind this interface (ADR-4):

```ts
interface PaymentProvider {
  readonly name: string; // stored in payments.provider
  readonly currencies: readonly string[]; // ISO 4217 codes; ['*'] = every currency
  createPayment(input: {
    paymentId: string;
    orderNumber: string;
    amount: bigint;
    currency: string;
    expiresAt: Date;
    returnUrl: string; // the order page
    language: string; // the customer's page locale
  }): Promise<
    | { status: 'completed'; providerRef: string }
    | { status: 'failed'; providerRef: string | null; reason: string }
    | { status: 'pending'; providerRef: string; redirectUrl: string }
  >;
  parseWebhook(request: { headers; body }): ParsedWebhook; // throws InvalidWebhookError
  fetchStatus?(paymentId: string): Promise<ProviderStatus>; // optional
  refund?(input: RefundInput): Promise<ProviderRefundResult>; // optional (PAY-03)
}
```

- `ParsedWebhook`: `eventKey` (unique with the provider name), `paymentId` (null when unknown), the raw `status`, `outcome` (`completed`, `failed`, `pending` or `ignored`), `providerRef`, `amount`, `currency`, `reason?`, `payload` (stored as is).
- `fetchStatus` is for reconciliation and is absent when the provider settles at once. It answers `completed` (with the `amount` and `currency` taken), `failed`, `pending` or `not_found`, and throws when the provider cannot be reached.
- `expiresAt` is the order's payment deadline, so a provider session does not outlive the hold.
- `refund` sends money back for a completed payment. `RefundInput`: `refundId`, `paymentId`, `providerRef`, `amount`, `currency`. It answers `completed` (with `providerRef`) or `failed` (with `reason`); **throwing means the outcome is unknown**, and the refund stays `pending`. It is absent when the provider cannot refund (`409 refund_unavailable`). See [Refunds](refunds.md#flows).

### Providers and the registry

Several providers run side by side (ADR-4). The variable `PAYMENT_PROVIDERS` is a comma list (`fake`, `liqpay`; see [Configuration](../platform/configuration.md)):

- the first is the default; empty or `none` turns online payment off;
- default `fake` outside production, empty in production; `fake` in production is refused at startup;
- `liqpay` needs its keys (see [LiqPay](#liqpay)).

[`payment-providers.ts`](../../../apps/api/src/payments/payment-providers.ts): `createPaymentProviders(config)` builds the enabled providers, injected as the `PAYMENT_PROVIDER_LIST` token. The `PaymentProviders` registry wraps it: `get(name)`, `enabled()`, `available(currency)` and `default(currency)`. A provider declares the `currencies` it accepts (`fake`: every currency, LiqPay: `UAH`, `USD`, `EUR`); one that does not accept the network currency is not offered.

Each attempt records `payments.provider`; its webhooks and status checks go to that provider. With no provider available (none enabled, or none accepting the network currency), `GET /payments/methods` lists only `in_store`, `POST /orders` with `online` answers `409` and `POST /orders/guest/payments` answers `409`. Orders learn this through `OnlinePaymentGate` (orders module): the payments module registers the check there, because it imports orders and not the other way round.

### Fake provider

[`FakePaymentProvider`](../../../apps/api/src/payments/fake-payment.provider.ts) accepts every payment at once (`completed`). It lets the whole flow run in development and tests, and is never allowed in production.

### LiqPay

[`LiqPayProvider`](../../../apps/api/src/payments/liqpay-payment.provider.ts), Checkout API v3. The checkout link is signed locally, so opening an attempt makes no network call and the attempt is `pending` with a `redirect_url` at once.

- Link: `data` is base64 JSON, `signature` is the base64 SHA-1 of `private + data + private`. A webhook signature is checked the same way, with a timing-safe compare.
- Parameters: `version` 3, `action` `pay`, `amount` as a number in major units, `currency`, `description` `Order <number>`, `order_id` = our payment id, `result_url` = `{STOREFRONT_URL}/{locale}/orders/{token}?payment=return`, `server_url` = `{API_PUBLIC_URL}/payments/webhooks/liqpay`, `language` `uk` or `en`, `expired_date` = the order's payment deadline (UTC, `YYYY-MM-DD HH:mm:ss`), `sandbox` 1 with `LIQPAY_SANDBOX`.
- Status mapping: `success` → completed; `sandbox` → completed only with `LIQPAY_SANDBOX`, else ignored; `failure`, `error` → failed; `reversed`, `subscribed`, `unsubscribed` → ignored; anything else → pending.
- A `success` webhook or status without amount and currency is rejected: a payment is never settled without the amount check.
- Status API: `POST https://www.liqpay.ua/api/request`, action `status`, 10 s timeout; `err_code` `payment_not_found` → `not_found`.
- Event key: `{liqpay payment_id or order_id}:{status}`.
- There is no void call for an unpaid LiqPay checkout: `expired_date` closes it.
- Locally, LiqPay webhooks need a public tunnel to the API.

## Starting a payment

`PaymentsService.start(orderToken, { provider?, locale? })`:

0. **Checks.** An unknown `provider` or an unsupported `locale` is `400`, checked before the token lookup. No available provider is `409`. Without `provider` the default one for the network currency is used.
1. **Transaction 1.** `OrderTransitions.lockAwaitingPayment` locks the order row (`SELECT … FOR UPDATE`) and checks it awaits an online payment, returning what is owed (`total - payment_total`). If a `pending` payment already exists it is returned as is, whatever provider was asked (idempotent), after the orphan rule below. Otherwise a `pending` row is inserted with that amount and provider.
2. **Provider call**, outside any transaction: a slow provider holds no lock.
3. **Transaction 2.**
   - `completed` or `failed`: `settle` (below).
   - `pending` (a redirect provider): `provider_ref` and `redirect_url` are stored, only while the row is still `pending` (a webhook may have settled it first). The customer finishes at the provider.
   - The provider throws: the payment is settled `failed` (the order's payment becomes `failed`, the customer may retry until the deadline) and the call answers `502`.

### Orphan rule

An attempt can stay `pending` without `redirect_url` when the process died between the transactions. An open attempt like that, older than 60 s (`ORPHAN_AFTER_MS`), whose provider has `fetchStatus`, is checked at the provider:

- `completed`: settled through `settleFromStatus` (the amount is checked) and returned settled;
- `failed` or `not_found`: settled `failed` (`abandoned`) and a new attempt opens;
- `pending`, an error, or an amount mismatch: returned as is.

## Counter payments

`PaymentsService.recordCounterPayment(tx, { orderId, method, amount, cashRounding, actor })` (POS-01, [Quick sale](../pos/quick-sale.md); POS-05, [Pickup handover](../pos/pickup-handover.md)) records money taken in the shop, in the caller's transaction. `method` is `pos_cash` (cash) or `pos_card` (the shop's bank terminal). No provider is called. It:

1. inserts a `completed` payment with `provider = 'pos'` (`COUNTER_PROVIDER`) and `settled_at` = now;
2. writes its `state_changes` row (`null → completed`, actor = the cashier);
3. calls `OrderTransitions.recordPayment`, which sets `payment_total` and applies `pay`.

The amount is the whole outstanding amount (the order total for a sale or an unpaid pickup order): no partial or split payment. The `pos` provider is not in the registry: it has no webhooks and no status checks. Reconciliation never touches a counter payment, because it is written `completed` and reconciliation reads only `pending` attempts. `listForOrder(orderId, db?)` accepts a transaction.

**Cash rounding (POS-07):** `amount` is always the exact outstanding amount, so order totals, refund limits and reports do not change. For `pos_cash` the caller passes the signed `cashRounding` (the cash due minus the amount, from the open shift's step, see [Cash shifts](../pos/cash-shifts.md#cash-rounding-pos-07)); the customer handed over `amount + cashRounding`. Card payments carry 0. `StaffPayment.cashRounding` exposes it.

## Settling

`PaymentsService.settle(paymentId, outcome)` is the **single completion path**; `settleIn(tx, …)` is the same inside a caller's transaction (the webhook uses it). In one transaction it locks the payment row, then:

- if the payment is not `pending`, returns it unchanged: settling twice, or a late or repeated webhook, cannot pay twice or undo a payment;
- sets `state`, `provider_ref`, `settled_at` and records the change in `state_changes` (event = the outcome, actor `null`; the start insert records `null → pending`), see [State history](../orders/order-states.md#state-history);
- `completed`: `OrderTransitions.recordPayment` (the payment is already stored as completed) has `OrderUpdater` recompute `payment_total`, applies `pay` once covered and confirms the order ([Orders](../orders/order-states.md#ordertransitions));
- `failed`: logs the reason (`warn`) and `OrderTransitions.recordPaymentFailure` marks the order's payment `failed`.

**One exception.** `completed` after `failed` is recorded, with a warning: the money was taken. It happens when the customer retried on LiqPay's page after a declined card, or when an attempt failed as `abandoned` was paid after all. `failed` never overrides `completed`. The order side allows `failed` → `paid`. A possible double charge (the customer also paid a newer attempt) shows as an overpayment, refunded with reason `overpayment` ([Refunds](refunds.md#reasons-and-limits)).

**Why no deadlock.** `start` locks the order, then inserts a payment row; it never waits for an existing payment row lock. `settle` locks the payment row, then the order. Because `start` takes no payment-row lock, the two orders of locking cannot form a cycle.

### Late payment on a cancelled order

If the provider completes a payment after the order was cancelled or expired, the payment is still recorded: the money was taken. `payment_total` grows, the order shows `cancelled` with `payment_state = paid`, and a warning is logged. The order appears in `GET /orders?refundDue=true` and is refunded with reason `order_cancelled` ([Refunds](refunds.md)).

## Webhooks

`POST /payments/webhooks/{provider}`, public (the signature is the authentication). Code: [`payments.service.ts`](../../../apps/api/src/payments/payments.service.ts). The provider named in the path parses the request, then in **one transaction**:

1. the payment is locked `FOR UPDATE`, filtered by id and provider (another provider's payment counts as unknown);
2. the outcome is computed: an amount or currency that differs from the attempt is a `mismatch`; an unknown payment is `ignored`;
3. the event is inserted into `payment_events` with `ON CONFLICT DO NOTHING`; a duplicate has no effect;
4. `completed` and `failed` go to `settleIn`.

Answers: `200 { received: true }` when processed or duplicate; `400` bad signature or payload (nothing is stored, the payload is never logged); `404` unknown or disabled provider.

- Unknown payment: stored `ignored`, a warning.
- Mismatch: stored `mismatch`, an error log, the payment is not settled.
- Metric `payment_webhooks_total{provider, outcome}`, outcome `completed`, `failed`, `pending`, `ignored`, `mismatch`, `duplicate` or `invalid`.

### The `payment_events` table

Code: [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts), migration `0029_payment_events`. The log of every verified webhook.

| Column        | Meaning                                                                               |
| ------------- | ------------------------------------------------------------------------------------- |
| `id`          | UUIDv7                                                                                |
| `provider`    | `PaymentProvider.name`                                                                |
| `event_key`   | the provider's idempotency key (`ParsedWebhook.eventKey`)                             |
| `payment_id?` | FK `payments`; null for an unknown payment                                            |
| `status`      | the provider's raw status                                                             |
| `outcome`     | enum `payment_event_outcome`: `completed`, `failed`, `pending`, `ignored`, `mismatch` |
| `payload`     | jsonb, the raw event                                                                  |
| `received_at` | when it arrived                                                                       |

Unique on `(provider, event_key)`; index on `payment_id`. The payload may hold the payer's masked card, phone, name or IP; no endpoint exposes it.

### Payload retention

[`PaymentEventRetention`](../../../apps/api/src/payments/payment-event-retention.service.ts) runs every day at 03:00 (skipped with `OUTBOX_RELAY=off`) and sets `payload` to `{}` on events received more than `PAYMENT_EVENT_PAYLOAD_RETENTION_DAYS` (180) days ago, 1000 rows per statement. Provider, event key, status, outcome and the payment link stay, so the history of an attempt and the duplicate check survive; the money record is `payments`. 180 days cover the card schemes' chargeback window (about 120 days) with a margin; the raw payload is not needed after that, and personal data is kept no longer than its purpose needs. A constant, not a setting.

## Reconciliation

[`PaymentReconciliation`](../../../apps/api/src/payments/payment-reconciliation.service.ts) is a cron every 5 minutes (skipped with `OUTBOX_RELAY=off`). It takes `pending` attempts older than 10 minutes whose provider has `fetchStatus`, in pages of 50, up to 10 pages per run, and asks the provider:

- `completed` or `failed`: `settleFromStatus`; an amount mismatch is an error log and the attempt stays `pending`;
- `not_found` and older than 30 minutes: settled `failed` (`abandoned`);
- still `pending` at the provider: left alone, because money may still arrive (the order's own deadline cancels the order);
- an error is logged and the run continues.

## Endpoints

Tag `payments`. Code: [`payments.controller.ts`](../../../apps/api/src/payments/payments.controller.ts), [`payments.contract.ts`](../../../apps/api/src/payments/payments.contract.ts).

| Method | Path                            | Access                         | What                                                                                                                                                                                        |
| ------ | ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/payments/methods`             | public                         | `{ methods, providers }`: `online` (only with a provider) and `in_store`; the providers offered for the network currency                                                                    |
| `POST` | `/orders/guest/payments`        | public, header `X-Order-Token` | optional body `{ provider?, locale? }`; opens an online payment for the amount still owed → `201` guest payment: `id`, `method`, `amount`, `state`, `redirectUrl`, `createdAt`, `settledAt` |
| `POST` | `/payments/webhooks/{provider}` | public, signed by the provider | [webhook](#webhooks) → `200 { received: true }`                                                                                                                                             |
| `GET`  | `/orders/{number}/payments`     | `orders:read`                  | the order's payments, oldest first: the guest payment plus `provider`, `providerRef`                                                                                                        |

- `POST /orders/guest/payments`: `400` missing or malformed token header, unknown provider or unsupported locale; `404` unknown token; `409` no provider is available, the order is paid in the store, already paid, not `placed` any more, or past its payment deadline; `502` the provider failed (the attempt is `failed`, try again). A repeated call while an attempt is open returns the same pending payment. A failed attempt may be retried until the deadline.
- `GET /orders/{number}/payments`: `400` bad number, `401`, `403` outside the user's locations, `404` unknown order. No new permission: `orders:read` plus location access.

## Decisions (PAY-01)

| Decision                                           | Why                                                                                                                                                                                                                                                |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `in_store` only with pickup                        | a courier order must be paid online; `in_store` + courier → `400`                                                                                                                                                                                  |
| Automatic confirm                                  | `in_store` at placement (system); `online` when paid; a manual `confirm` of an unpaid online order → `409`                                                                                                                                         |
| Payment starts after placement, in its own request | the provider is called outside any transaction; placement stays fast and idempotent; a failed payment can be retried until the deadline                                                                                                            |
| One completion path, `settle`                      | locks the payment row and is idempotent; the webhook calls the same method (`settleIn`)                                                                                                                                                            |
| The orders module writes the order                 | payments never update `orders`; `OrderTransitions.recordPayment` / `recordPaymentFailure`; `payment_total` is written by `OrderUpdater` (ORD-06), which reads the completed payments through `OrderPaymentTotals`, registered by `PaymentsService` |
| The 15-minute hold is a DB deadline swept by cron  | `orders.payment_expires_at` + `PaymentExpiry`, same as `PickupExpiry`: no BullMQ yet, a lost queue cannot strand an expiry; the hold is a constant                                                                                                 |
| A payment after cancellation is still recorded     | the money was taken: `cancelled` + `paid`, warning logged, refunded later (PAY-03); the provider session gets `expiresAt` = the deadline to keep this rare                                                                                         |
| Provider error → payment `failed`, `502`           | the customer can try again                                                                                                                                                                                                                         |
| No new permission                                  | staff read payments with `orders:read` and location access                                                                                                                                                                                         |

## Decisions (PAY-02)

| Decision                                       | Why                                                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Several providers side by side                 | owner decision for ADR-4: `PAYMENT_PROVIDERS` list, a registry, `payments.provider` per attempt; monobank and WayForPay are added later |
| A provider declares its currencies             | one that does not accept the network currency is not offered                                                                            |
| LiqPay link signed locally                     | opening an attempt needs no network call and cannot fail half-way                                                                       |
| Amount and currency are checked on every event | a payment is never settled on a status alone; a difference is stored as `mismatch` and not settled                                      |
| Idempotency by `(provider, event_key)`         | a repeated webhook inserts nothing and changes nothing                                                                                  |
| The payment is locked before the event insert  | the event's foreign key takes a weaker lock on the payment first, and two concurrent webhooks deadlocked ([journal](journal.md))        |
| `completed` after `failed` is recorded         | the money was taken; the late success must not be dropped ([journal](journal.md))                                                       |
| Reconciliation leaves `pending` alone          | money may still arrive; only `not_found` after 30 minutes becomes `abandoned`                                                           |
| Webhook payload stored raw                     | for investigation; never exposed, never logged                                                                                          |

## Accepted trade-off: the order token in `result_url`

The guest order token is part of LiqPay's `result_url`, so LiqPay sees it. The token only opens the order's status page and starts its payment; LiqPay is a regulated payment institution that already processes the payment itself. Leaving the token out would need the browser to remember it across the redirect, which breaks when a bank app returns the customer to another browser. Revisit when customer accounts or order notifications give another way back to the order.

## Not done yet

- monobank: PAY-04. WayForPay: PAY-05.
- Refunds by monobank and WayForPay: PAY-04, PAY-05. Other gaps: [Refunds](refunds.md#not-done-yet). POS payments and payment at pickup: POS-01 / POS-05 (done).
- An admin screen for orders and payments; choosing the provider per location or in the admin.
