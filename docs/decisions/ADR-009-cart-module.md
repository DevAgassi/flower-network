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
4. A Redis implementation is substituted only if the k6 load tests (PLT-09) show the need.

## Consequences

The "stateless" argument does not decide between Redis and PostgreSQL: the application server holds no state in either case. PostgreSQL carries the cart load of a network of 5 to 9 shops, including the peaks of 14 February and 8 March; Redis becomes reasonable at the scale of a large marketplace. Details: [Cart](../modules/cart/cart.md), [Price calculator](../modules/pricing/calculator.md). Planned: PLT-09 ([#80](https://github.com/DevAgassi/flower-network/issues/80)).
