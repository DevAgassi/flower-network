---
title: Payments
module: payments
kind: overview
audience: [developer]
---

# Payments

How an order gets paid. The customer chooses a payment method at checkout; an online order is paid through a payment provider that sits behind the `PaymentProvider` interface (ADR-4), an in-store order is paid at the counter later. Each attempt to take money is one row in `payments`; the order learns about it only through `OrderTransitions`.

Roadmap: PAY-01 ([#63](https://github.com/DevAgassi/flower-network/issues/63)), PAY-02 ([#64](https://github.com/DevAgassi/flower-network/issues/64)), PAY-03 ([#75](https://github.com/DevAgassi/flower-network/issues/75)) in [ROADMAP.md](../../../ROADMAP.md) · [Journal](journal.md) · Decision: [ADR-4](../../decisions/ADR-004-payment-providers.md)

## Data model

`payments`: one row per attempt to take money (order, method, provider, amount, `pending` / `completed` / `failed`, the provider's reference). `payment_events`: the log of verified provider webhooks, unique per `(provider, event_key)`. Columns: [Payments](payments.md#the-payments-table), [events](payments.md#the-payment_events-table). `refunds`: money sent back for one completed payment (reason, amount, `pending` / `completed` / `failed`), plus `orders.refund_total`. Columns: [Refunds](refunds.md#data). Staff steps: [Refund a customer](guides/refunds.md).

## Pieces

| Piece                                                                                                                 | Code                                                                                                                                                                               | Reference                                           |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Tables `payments`, `payment_events`, enums `payment_method`, `payment_state`, `payment_event_outcome`                 | [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts)                                                                                                          | [Payments](payments.md#the-payments-table)          |
| `PaymentProvider` interface and the `PAYMENT_PROVIDERS` choice                                                        | [`payment-provider.ts`](../../../apps/api/src/payments/payment-provider.ts)                                                                                                        | [Payments](payments.md#paymentprovider)             |
| `PaymentProviders` registry: the enabled providers, by currency                                                       | [`payment-providers.ts`](../../../apps/api/src/payments/payment-providers.ts)                                                                                                      | [Payments](payments.md#providers-and-the-registry)  |
| `LiqPayProvider`: LiqPay Checkout                                                                                     | [`liqpay-payment.provider.ts`](../../../apps/api/src/payments/liqpay-payment.provider.ts)                                                                                          | [Payments](payments.md#liqpay)                      |
| `MonobankProvider`: Plata by mono, and the bank's webhook key                                                         | [`monobank-payment.provider.ts`](../../../apps/api/src/payments/monobank-payment.provider.ts), [`monobank-webhook-key.ts`](../../../apps/api/src/payments/monobank-webhook-key.ts) | [Payments](payments.md#monobank)                    |
| `WayForPayProvider`: WayForPay purchase page                                                                          | [`wayforpay-payment.provider.ts`](../../../apps/api/src/payments/wayforpay-payment.provider.ts)                                                                                    | [Payments](payments.md#wayforpay)                   |
| `RefundReconciliation`: cron that settles refunds without an answer                                                   | [`refund-reconciliation.service.ts`](../../../apps/api/src/payments/refund-reconciliation.service.ts)                                                                              | [Refunds](refunds.md#refund-reconciliation)         |
| `PaymentReconciliation`: cron that settles stuck attempts                                                             | [`payment-reconciliation.service.ts`](../../../apps/api/src/payments/payment-reconciliation.service.ts)                                                                            | [Payments](payments.md#reconciliation)              |
| `PaymentEventRetention`: daily cron that clears old webhook payloads                                                  | [`payment-event-retention.service.ts`](../../../apps/api/src/payments/payment-event-retention.service.ts)                                                                          | [Payments](payments.md#payload-retention)           |
| `FakePaymentProvider`: development stand-in                                                                           | [`fake-payment.provider.ts`](../../../apps/api/src/payments/fake-payment.provider.ts)                                                                                              | [Payments](payments.md#fake-provider)               |
| `PaymentsService`: `start`, `settle`, `settleIn`, webhooks, `listForOrder`                                            | [`payments.service.ts`](../../../apps/api/src/payments/payments.service.ts)                                                                                                        | [Payments](payments.md#starting-a-payment)          |
| Endpoints `/payments/methods`, `/orders/guest/payments`, `/payments/webhooks/{provider}`, `/orders/{number}/payments` | [`payments.controller.ts`](../../../apps/api/src/payments/payments.controller.ts)                                                                                                  | [Payments](payments.md#endpoints)                   |
| `PaymentExpiry`: cron that cancels unpaid online orders                                                               | [`payment-expiry.service.ts`](../../../apps/api/src/orders/payment-expiry.service.ts)                                                                                              | [Orders](../orders/order-states.md#payment-expiry)  |
| Table `refunds`, enums `refund_reason`, `refund_state`                                                                | [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts)                                                                                                          | [Refunds](refunds.md#data)                          |
| `RefundsService`: `create`, `settle`, `resolve`, the only writer of `refunds.state`                                   | [`refunds.service.ts`](../../../apps/api/src/payments/refunds.service.ts)                                                                                                          | [Refunds](refunds.md#flows)                         |
| Pure limits per reason, and the value of returned goods                                                               | [`refund-limits.ts`](../../../apps/api/src/payments/refund-limits.ts), [`returned-value.ts`](../../../apps/api/src/orders/returned-value.ts)                                       | [Refunds](refunds.md#reasons-and-limits)            |
| `CounterRefundDrawer`: port to the cash shift, registered by `pos`                                                    | [`counter-refund-drawer.ts`](../../../apps/api/src/payments/counter-refund-drawer.ts)                                                                                              | [Refunds](refunds.md#counter-payment)               |
| Endpoints `/orders/{number}/refunds`, `/refunds`, `/refunds/{id}`, `/refunds/{id}/resolve`                            | [`refunds.controller.ts`](../../../apps/api/src/payments/refunds.controller.ts)                                                                                                    | [Refunds](refunds.md#api)                           |
| Refund queue of received returns: `GET /returns?refundDue=true`, `POST /returns/{id}/waive-refund`                    | [`returns.controller.ts`](../../../apps/api/src/orders/returns.controller.ts)                                                                                                      | [Returns](../orders/returns.md#refund-queue-pay-06) |

Tests: [`payments.e2e-spec.ts`](../../../apps/api/test/payments.e2e-spec.ts), [`payments-monobank.e2e-spec.ts`](../../../apps/api/test/payments-monobank.e2e-spec.ts), [`payments-wayforpay.e2e-spec.ts`](../../../apps/api/test/payments-wayforpay.e2e-spec.ts), [`refunds.e2e-spec.ts`](../../../apps/api/test/refunds.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  web[storefront checkout and status page] -- X-Order-Token --> ctl[PaymentsController]
  staff[staff, orders:read] --> ctl
  ctl --> svc[PaymentsService]
  svc --> reg[PaymentProviders registry]
  reg -->|createPayment, outside any transaction| prov[PaymentProvider<br/>fake | liqpay | monobank | wayforpay]
  prov -. webhook .-> ctl
  rec[PaymentReconciliation cron] -->|fetchStatus| prov
  rec -->|settleFromStatus| svc
  svc -->|lockAwaitingPayment, recordPayment, recordPaymentFailure| tr[OrderTransitions<br/>orders]
  svc --> db[(payments, payment_events)]
  tr -->|recordPayment| upd[OrderUpdater<br/>orders]
  upd --> odb[(orders)]
  tr --> odb
  svc -. registers reader .-> upd
  cron[PaymentExpiry cron] -->|cancel, system| tr
```

## Rules

- The payments module never writes `orders`: `payment_state` and the automatic confirm go through `OrderTransitions`, `payment_total` through `OrderUpdater` ([Orders](../orders/order-states.md#ordertransitions), [OrderUpdater](../orders/order-states.md#orderupdater)). `PaymentsService` registers the reader of completed payments in `OrderPaymentTotals` at start-up, so orders never query `payments`.
- The provider is never called inside a database transaction.
- One completion path: `PaymentsService.settle`. The provider's immediate answer, the webhook and reconciliation all end in it (`settleIn` inside a transaction). A payment that becomes `completed` records its online fiscal `sale` receipt in the same transaction through `FiscalDocuments` ([Fiscal](../fiscal/README.md#online-register), FSC-02).
- At most one `pending` payment per order.
- A webhook is verified by the provider's signature, stored once per `(provider, event_key)`, and settles only when amount and currency match the attempt.
- The payment row is locked `FOR UPDATE` before the `payment_events` insert.
- Refunds: `RefundsService` is the only writer of `refunds.state`; `refund_total` goes through `OrderUpdater`, the payment state through `OrderTransitions.recordRefund`. The provider's refund call is outside any transaction; a provider that does not answer leaves the refund `pending` (never sent again) until the provider reports its outcome (monobank, WayForPay, `RefundReconciliation`) or a person resolves it. Every create takes an `Idempotency-Key`. Counter refunds run inside the store's open cash shift.

## Not yet

- WayForPay for real customers: waits for a merchant account to check a payment and a refund with, [#247](https://github.com/DevAgassi/flower-network/issues/247) ([Payments](payments.md#wayforpay)).
- monobank for real customers: blocked until there is a real or test token to check the adapter with, [#243](https://github.com/DevAgassi/flower-network/issues/243) ([Payments](payments.md#monobank)).
- Customer email, store credit and automatic reconciliation of pending LiqPay refunds: [Refunds](refunds.md#not-done-yet).
- POS payments (`pos_cash`, `pos_card`) and payment at pickup: POS-01 / POS-05.
- An admin screen for orders and payments; choosing the provider per location or in the admin.
