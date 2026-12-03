---
title: Payments
module: payments
kind: overview
audience: [developer]
---

# Payments

How an order gets paid. The customer chooses a payment method at checkout; an online order is paid through a payment provider that sits behind the `PaymentProvider` interface (ADR-4), an in-store order is paid at the counter later. Each attempt to take money is one row in `payments`; the order learns about it only through `OrderTransitions`.

Roadmap: PAY-01 ([#63](https://github.com/DevAgassi/flower-network/issues/63)) in [ROADMAP.md](../../../ROADMAP.md) · Spec: [init.md §4.5.3, §4.5.7, §4.6, ADR-4](../../../init.md)

## Pieces

| Piece                                                                                | Code                                                                                  | Reference                                    |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------- |
| Table `payments`, enums `payment_method`, `payment_state`                            | [`payments.schema.ts`](../../../apps/api/src/payments/payments.schema.ts)             | [Payments](payments.md#the-payments-table)   |
| `PaymentProvider` interface and the `PAYMENT_PROVIDER` choice                        | [`payment-provider.ts`](../../../apps/api/src/payments/payment-provider.ts)           | [Payments](payments.md#paymentprovider)      |
| `FakePaymentProvider`: development stand-in                                          | [`fake-payment.provider.ts`](../../../apps/api/src/payments/fake-payment.provider.ts) | [Payments](payments.md#fake-provider)        |
| `PaymentsService`: `start`, `settle`, `listForOrder`                                 | [`payments.service.ts`](../../../apps/api/src/payments/payments.service.ts)           | [Payments](payments.md#starting-a-payment)   |
| Endpoints `/payments/methods`, `/orders/guest/payments`, `/orders/{number}/payments` | [`payments.controller.ts`](../../../apps/api/src/payments/payments.controller.ts)     | [Payments](payments.md#endpoints)            |
| `PaymentExpiry`: cron that cancels unpaid online orders                              | [`payment-expiry.service.ts`](../../../apps/api/src/orders/payment-expiry.service.ts) | [Orders](../orders/orders.md#payment-expiry) |

Tests: [`payments.e2e-spec.ts`](../../../apps/api/test/payments.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  web[storefront checkout and status page] -- X-Order-Token --> ctl[PaymentsController]
  staff[staff, orders:read] --> ctl
  ctl --> svc[PaymentsService]
  svc -->|createPayment, outside any transaction| prov[PaymentProvider<br/>fake | none]
  svc -->|lockAwaitingPayment, recordPayment, recordPaymentFailure| tr[OrderTransitions<br/>orders]
  svc --> db[(payments)]
  tr --> odb[(orders)]
  cron[PaymentExpiry cron] -->|cancel, system| tr
```

## Rules

- The payments module never writes `orders`: `payment_total`, `payment_state` and the automatic confirm go through `OrderTransitions` ([Orders](../orders/orders.md#ordertransitions)).
- The provider is never called inside a database transaction.
- One completion path: `PaymentsService.settle`. Today the provider's immediate answer calls it; PAY-02's webhook will call the same method.
- At most one `pending` payment per order.

## Not yet

- A real provider, webhooks, `payment_events`, the return page after a redirect, voiding a provider session on expiry: PAY-02 ([#64](https://github.com/DevAgassi/flower-network/issues/64)).
- Refunds, including the refund of a payment that arrived after the order was cancelled: PAY-03 ([#75](https://github.com/DevAgassi/flower-network/issues/75)).
- POS payments (`pos_cash`, `pos_card`) and payment at pickup: POS-01 / POS-05.
- An admin screen for orders and payments.
