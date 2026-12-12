---
title: Payments
module: payments
kind: overview
audience: [developer]
---

# Payments

How an order gets paid. The customer chooses a payment method at checkout; an online order is paid through a payment provider that sits behind the `PaymentProvider` interface (ADR-4), an in-store order is paid at the counter later. Each attempt to take money is one row in `payments`; the order learns about it only through `OrderTransitions`.

Roadmap: PAY-01 ([#63](https://github.com/DevAgassi/flower-network/issues/63)), PAY-02 ([#64](https://github.com/DevAgassi/flower-network/issues/64)) in [ROADMAP.md](../../../ROADMAP.md) · [Journal](journal.md) · Decision: [ADR-4](../../decisions/ADR-004-payment-providers.md)

## Data model

`payments`: one row per attempt to take money (order, method, provider, amount, `pending` / `completed` / `failed`, the provider's reference). `payment_events`: the log of verified provider webhooks, unique per `(provider, event_key)`. Columns: [Payments](payments.md#the-payments-table), [events](payments.md#the-payment_events-table). Refunds: Planned: PAY-03 ([#75](https://github.com/DevAgassi/flower-network/issues/75)).

## Pieces

| Piece                                                                                                                 | Code                                                                                                      | Reference                                          |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Tables `payments`, `payment_events`, enums `payment_method`, `payment_state`, `payment_event_outcome`                 | [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts)                                 | [Payments](payments.md#the-payments-table)         |
| `PaymentProvider` interface and the `PAYMENT_PROVIDERS` choice                                                        | [`payment-provider.ts`](../../../apps/api/src/payments/payment-provider.ts)                               | [Payments](payments.md#paymentprovider)            |
| `PaymentProviders` registry: the enabled providers, by currency                                                       | [`payment-providers.ts`](../../../apps/api/src/payments/payment-providers.ts)                             | [Payments](payments.md#providers-and-the-registry) |
| `LiqPayProvider`: LiqPay Checkout                                                                                     | [`liqpay-payment.provider.ts`](../../../apps/api/src/payments/liqpay-payment.provider.ts)                 | [Payments](payments.md#liqpay)                     |
| `PaymentReconciliation`: cron that settles stuck attempts                                                             | [`payment-reconciliation.service.ts`](../../../apps/api/src/payments/payment-reconciliation.service.ts)   | [Payments](payments.md#reconciliation)             |
| `PaymentEventRetention`: daily cron that clears old webhook payloads                                                  | [`payment-event-retention.service.ts`](../../../apps/api/src/payments/payment-event-retention.service.ts) | [Payments](payments.md#payload-retention)          |
| `FakePaymentProvider`: development stand-in                                                                           | [`fake-payment.provider.ts`](../../../apps/api/src/payments/fake-payment.provider.ts)                     | [Payments](payments.md#fake-provider)              |
| `PaymentsService`: `start`, `settle`, `settleIn`, webhooks, `listForOrder`                                            | [`payments.service.ts`](../../../apps/api/src/payments/payments.service.ts)                               | [Payments](payments.md#starting-a-payment)         |
| Endpoints `/payments/methods`, `/orders/guest/payments`, `/payments/webhooks/{provider}`, `/orders/{number}/payments` | [`payments.controller.ts`](../../../apps/api/src/payments/payments.controller.ts)                         | [Payments](payments.md#endpoints)                  |
| `PaymentExpiry`: cron that cancels unpaid online orders                                                               | [`payment-expiry.service.ts`](../../../apps/api/src/orders/payment-expiry.service.ts)                     | [Orders](../orders/order-states.md#payment-expiry) |

Tests: [`payments.e2e-spec.ts`](../../../apps/api/test/payments.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  web[storefront checkout and status page] -- X-Order-Token --> ctl[PaymentsController]
  staff[staff, orders:read] --> ctl
  ctl --> svc[PaymentsService]
  svc --> reg[PaymentProviders registry]
  reg -->|createPayment, outside any transaction| prov[PaymentProvider<br/>fake | liqpay]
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
- One completion path: `PaymentsService.settle`. The provider's immediate answer, the webhook and reconciliation all end in it (`settleIn` inside a transaction).
- At most one `pending` payment per order.
- A webhook is verified by the provider's signature, stored once per `(provider, event_key)`, and settles only when amount and currency match the attempt.
- The payment row is locked `FOR UPDATE` before the `payment_events` insert.

## Not yet

- monobank: PAY-04. WayForPay: PAY-05.
- Refunds, including the refund of a payment that arrived after the order was cancelled: PAY-03 ([#75](https://github.com/DevAgassi/flower-network/issues/75)).
- POS payments (`pos_cash`, `pos_card`) and payment at pickup: POS-01 / POS-05.
- An admin screen for orders and payments; choosing the provider per location or in the admin.
