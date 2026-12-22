---
title: 'ADR-9: Cart is a separate module stored in PostgreSQL'
module: architecture
kind: reference
audience: [developer]
---

# ADR-9: Cart is a separate module stored in PostgreSQL

- **Status:** accepted
- **Date:** 2026-11-15
- **Feature:** CRT-01 ([#54](https://github.com/DevAgassi/flower-network/issues/54)); Redis cart check in PLT-09 ([#80](https://github.com/DevAgassi/flower-network/issues/80))

## Context

In Spree the cart is an `orders` row with `state = cart`. The first version of the design kept the cart in Redis with a TTL. Two independent questions had to be decided: is the cart an order or its own entity, and where is it stored.

**Question 1: cart apart from the order**

|                            | Cart = order (Spree)                                                                 | Separate cart                    |
| -------------------------- | ------------------------------------------------------------------------------------ | -------------------------------- |
| Reuse of price calculation | One code path                                                                        | Needs a shared `PriceCalculator` |
| Clean `orders`             | Abandoned carts (most of them) stay in `orders`; cleanup and a filter in every query | Only real orders                 |
| Bot and crawler carts      | In the financial table                                                               | Isolated                         |
| Module boundaries          | One module and table                                                                 | `cart` and `orders` apart        |

**Question 2: storage**

|                                        | Redis                                                    | PostgreSQL                                |
| -------------------------------------- | -------------------------------------------------------- | ----------------------------------------- |
| Load on the main database              | None                                                     | A write on every cart action              |
| Cleanup                                | TTL                                                      | A background worker                       |
| Reliability                            | Loss on restart or eviction without AOF and `noeviction` | Durable                                   |
| Abandoned-cart analytics and reminders | Data disappears after the TTL                            | Plain SQL                                 |
| Checkout                               | Two stores                                               | One transaction: cart, order, reservation |

## Decision

1. The cart is its own module, `cart`, not a state of the order.
2. Storage at the start is PostgreSQL (`carts`, `cart_items`) behind the `CartRepository` interface.
3. The calculation of sums lives in the `pricing` module (`PriceCalculator`), used by both `cart` and `orders`.
4. A Redis implementation is substituted only if the k6 load tests (PLT-09) show the need. They did not: see [the result](#result-of-the-check-plt-09).

## Consequences

The "stateless" argument does not decide between Redis and PostgreSQL: the application server holds no state in either case. PostgreSQL carries the cart load of a network of 5 to 9 shops, including the peaks of 14 February and 8 March; Redis becomes reasonable at the scale of a large marketplace. Details: [Cart](../modules/cart/cart.md), [Price calculator](../modules/pricing/calculator.md).

## Result of the check (PLT-09)

Measured on 2026-12-22 ([Load tests](../modules/platform/load-tests.md#results-of-2026-12-22)). **Carts stay in PostgreSQL.**

The issue fixed a rule before measuring: Redis is worth building only if cart storage takes more than a third of a cart write request at five times the assumed peak, or if carts break the time limits there.

- **The share is above a third.** Setting a line takes 16.8 ms (median), and its storage calls about 8 ms of it (two reads and a write), roughly half. Redis would save about 6.5 ms.
- **The limits are not broken.** 95% of these requests take under 21 ms, the limit is 500 ms. All limits still hold at three times the target load, and then the processor of the API process ends, not PostgreSQL.

The first condition was met, but it was a bad measure: a share says nothing about need when the whole request is this short. A customer does not notice 6.5 ms, while Redis would cost the single transaction of cart, order and reservation at checkout, and a second store to keep durable. Look again when cart requests come near their limit, or when PostgreSQL, not the API process, is the first to run out.
