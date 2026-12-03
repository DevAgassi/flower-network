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

| Column                  | Values                                | Meaning                                                 |
| ----------------------- | ------------------------------------- | ------------------------------------------------------- |
| `orders.payment_method` | `online`, `in_store`                  | what the customer chose at checkout                     |
| `payments.method`       | `online_card`, `pos_cash`, `pos_card` | how one payment record was actually made (init.md §4.6) |

`in_store` is only for pickup: a courier order must be paid online, because the recipient is usually not the buyer. Today only `online_card` payments exist; the POS ones come with POS-01 / POS-05.

## The `payments` table

Code: [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts).

| Column                                    | Meaning                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| `id`                                      | UUIDv7                                                                                   |
| `order_id`                                | FK `orders`                                                                              |
| `method`                                  | enum `payment_method`                                                                    |
| `provider`                                | `PaymentProvider.name` of the provider that took it (`fake`)                             |
| `amount`                                  | `bigint` minor units of the network currency; what the attempt asked for                 |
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
- `payments_order_id_idx` on `order_id`.

A settled payment is never changed again. Refunds will be separate rows (PAY-03). Any payment locks the network currency (`MoneySourceRegistry`, source `payments`).

## `PaymentProvider`

Code: [`payment-provider.ts`](../../../apps/api/src/payments/payment-provider.ts). Every provider sits behind this interface (ADR-4):

```ts
interface PaymentProvider {
  readonly name: string; // stored in payments.provider
  createPayment(input: {
    paymentId: string;
    orderNumber: string;
    amount: bigint;
    currency: string;
    expiresAt: Date;
  }): Promise<
    | { status: 'completed'; providerRef: string }
    | { status: 'failed'; providerRef: string | null; reason: string }
    | { status: 'pending'; providerRef: string; redirectUrl: string }
  >;
}
```

The provider is injected with the `PAYMENT_PROVIDER` token (`null` for `none`). The variable `PAYMENT_PROVIDER` (`fake` | `none`, see [Configuration](../platform/configuration.md)):

- default `fake` outside production, `none` in production;
- `fake` in production is refused at startup;
- with `none`, online payment is off: `GET /payments/methods` lists only `in_store`, `POST /orders` with `online` answers `409`, `POST /orders/guest/payments` answers `409`.

`expiresAt` is the order's payment deadline, so a provider session does not outlive the hold.

### Fake provider

[`FakePaymentProvider`](../../../apps/api/src/payments/fake-payment.provider.ts) accepts every payment at once (`completed`). It lets the whole flow run in development and tests, and is never allowed in production.

## Starting a payment

`PaymentsService.start(orderToken)`:

1. **Transaction 1.** `OrderTransitions.lockAwaitingPayment` locks the order row (`SELECT … FOR UPDATE`) and checks it awaits an online payment, returning what is owed (`total - payment_total`). If a `pending` payment already exists it is returned as is (idempotent). Otherwise a `pending` row is inserted with that amount.
2. **Provider call**, outside any transaction: a slow provider holds no lock.
3. **Transaction 2.**
   - `completed` or `failed`: `settle` (below).
   - `pending` (a redirect provider): `provider_ref` and `redirect_url` are stored, only while the row is still `pending` (a webhook may have settled it first). The customer finishes at the provider.
   - The provider throws: the payment is settled `failed` (the order's payment becomes `failed`, the customer may retry until the deadline) and the call answers `502`.

## Settling

`PaymentsService.settle(paymentId, outcome)` is the **single completion path**. In one transaction it locks the payment row, then:

- if the payment is not `pending`, returns it unchanged: settling twice, or a late or repeated webhook, cannot pay twice or undo a payment;
- sets `state`, `provider_ref`, `settled_at`;
- `completed`: `OrderTransitions.recordPayment` adds the amount to the order, applies `pay` once covered and confirms the order ([Orders](../orders/orders.md#ordertransitions));
- `failed`: logs the reason (`warn`) and `OrderTransitions.recordPaymentFailure` marks the order's payment `failed`.

**Why no deadlock.** `start` locks the order, then inserts a payment row; it never waits for an existing payment row lock. `settle` locks the payment row, then the order. Because `start` takes no payment-row lock, the two orders of locking cannot form a cycle.

### Late payment on a cancelled order

If the provider completes a payment after the order was cancelled or expired, the payment is still recorded: the money was taken. `payment_total` grows, the order shows `cancelled` with `payment_state = paid`, and a warning is logged. The refund is PAY-03.

## Endpoints

Tag `payments`. Code: [`payments.controller.ts`](../../../apps/api/src/payments/payments.controller.ts), [`payments.contract.ts`](../../../apps/api/src/payments/payments.contract.ts).

| Method | Path                        | Access                         | What                                                                                                                                                |
| ------ | --------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/payments/methods`         | public                         | `{ methods }`: `online` (only with a provider) and `in_store`                                                                                       |
| `POST` | `/orders/guest/payments`    | public, header `X-Order-Token` | opens an online payment for the amount still owed → `201` guest payment: `id`, `method`, `amount`, `state`, `redirectUrl`, `createdAt`, `settledAt` |
| `GET`  | `/orders/{number}/payments` | `orders:read`                  | the order's payments, oldest first: the guest payment plus `provider`, `providerRef`                                                                |

- `POST /orders/guest/payments`: `400` missing or malformed token header; `404` unknown token; `409` online payment is off, the order is paid in the store, already paid, not `placed` any more, or past its payment deadline; `502` the provider failed (the attempt is `failed`, try again). A repeated call while an attempt is open returns the same pending payment. A failed attempt may be retried until the deadline.
- `GET /orders/{number}/payments`: `400` bad number, `401`, `403` outside the user's locations, `404` unknown order. No new permission: `orders:read` plus location access.

## Decisions (PAY-01)

| Decision                                           | Why                                                                                                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `in_store` only with pickup                        | a courier order must be paid online; `in_store` + courier → `400`                                                                                   |
| Automatic confirm                                  | `in_store` at placement (system); `online` when paid; a manual `confirm` of an unpaid online order → `409`                                          |
| Payment starts after placement, in its own request | the provider is called outside any transaction; placement stays fast and idempotent; a failed payment can be retried until the deadline             |
| One completion path, `settle`                      | locks the payment row and is idempotent; PAY-02's webhook calls the same method                                                                     |
| The orders module writes the order                 | payments never update `orders`; `OrderTransitions.recordPayment` / `recordPaymentFailure`; ORD-06 later moves `payment_total` into `OrderUpdater`   |
| The 15-minute hold is a DB deadline swept by cron  | `orders.payment_expires_at` + `PaymentExpiry`, same as `PickupExpiry`: no BullMQ yet, a lost queue cannot strand an expiry; the hold is a constant  |
| A payment after cancellation is still recorded     | the money was taken: `cancelled` + `paid`, warning logged, refund in PAY-03; the provider session gets `expiresAt` = the deadline to keep this rare |
| Provider error → payment `failed`, `502`           | the customer can try again                                                                                                                          |
| No new permission                                  | staff read payments with `orders:read` and location access                                                                                          |

## Not done yet

- A real provider, webhooks, `payment_events`, return URL after a redirect, voiding a provider session on expiry: PAY-02 ([#64](https://github.com/DevAgassi/flower-network/issues/64)).
- Refunds: PAY-03 ([#75](https://github.com/DevAgassi/flower-network/issues/75)). POS payments and payment at pickup: POS-01 / POS-05.
- An admin screen for orders and payments.
