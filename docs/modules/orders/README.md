---
title: Orders
module: orders
kind: overview
audience: [developer]
---

# Orders

What a customer bought, from which store, at which price. A cart (ADR-9) becomes an order at checkout; from then on the order keeps its own snapshot of names, SKUs and prices, so catalog changes never rewrite history. Every discount or charge is a separate adjustment row with its level and source.

Roadmap: ORD-01 ([#55](https://github.com/DevAgassi/flower-network/issues/55)), ORD-02 ([#61](https://github.com/DevAgassi/flower-network/issues/61)), ORD-03 ([#62](https://github.com/DevAgassi/flower-network/issues/62), stock reservations), FUL-01 ([#56](https://github.com/DevAgassi/flower-network/issues/56), shipments), FUL-02 ([#57](https://github.com/DevAgassi/flower-network/issues/57), delivery cost), ORD-05 ([#85](https://github.com/DevAgassi/flower-network/issues/85), state history), ORD-06 ([#86](https://github.com/DevAgassi/flower-network/issues/86), `OrderUpdater`), PAY-01 ([#63](https://github.com/DevAgassi/flower-network/issues/63), payment method and deadline; see [Payments](../payments/README.md)), POS-01 ([#68](https://github.com/DevAgassi/flower-network/issues/68), counter sales of channel `pos`; see [POS](../pos/README.md)), ORD-04 ([#74](https://github.com/DevAgassi/flower-network/issues/74), returns), ADM-08 ([#225](https://github.com/DevAgassi/flower-network/issues/225), admin screen) in [ROADMAP.md](../../../ROADMAP.md) · Decisions: [ADR-2](../../decisions/ADR-002-one-location-per-order.md), [ADR-3](../../decisions/ADR-003-guest-orders-and-customer-accounts.md)

## Data model

| Table                   | Holds                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `orders`                | the order: `number`, guest `token`, channel, store, three states, payment method, contact, totals   |
| `order_items`           | snapshot of each line: name, SKU, unit price, FIFO cost (filled when the sale is posted), line kind |
| `order_item_components` | components of a custom bouquet line, with their prices at the sale                                  |
| `order_adjustments`     | every discount, promotion or delivery charge, with level and source                                 |
| `return_authorizations` | a return (`RA-<n>`): order, reason, state, total cost ([Returns](returns.md#data))                  |
| `return_items`          | one line of a return: order line, quantity, decision, cost                                          |
| `state_changes`         | history of every state transition ([details](order-states.md#state-history))                        |

Columns and constraints: [Orders](orders.md#tables). One order is one store and one shipment ([ADR-2](../../decisions/ADR-002-one-location-per-order.md)). The shipment, payments and reservations live in [Fulfillment](../fulfillment/README.md), [Payments](../payments/README.md) and [Inventory](../inventory/reservations.md).

## Pieces

| Piece                                                                         | Code                                                                                                                                                   | Reference                                                  |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Tables `orders`, `order_items`, `order_adjustments`                           | [`orders.schema.ts`](../../../apps/api/src/orders/orders.schema.ts)                                                                                    | [Orders](orders.md#tables)                                 |
| `OrdersService`: place from cart, guest view, staff reads                     | [`orders.service.ts`](../../../apps/api/src/orders/orders.service.ts)                                                                                  | [Orders](orders.md#placing-an-order)                       |
| `buildOrderRows`: pure mapping of a quote to the order's rows                 | [`order-snapshot.ts`](../../../apps/api/src/orders/order-snapshot.ts)                                                                                  | [Orders](orders.md#snapshot)                               |
| State machines for `state` and `payment_state`                                | [`order-state-machine.ts`](../../../apps/api/src/orders/order-state-machine.ts)                                                                        | [States and transitions](order-states.md#states)           |
| `OrderTransitions`: the only writer of the states                             | [`order-transitions.service.ts`](../../../apps/api/src/orders/order-transitions.service.ts)                                                            | [States and transitions](order-states.md#ordertransitions) |
| `PickupExpiry`: cron that expires uncollected pickup orders                   | [`pickup-expiry.service.ts`](../../../apps/api/src/orders/pickup-expiry.service.ts)                                                                    | [States and transitions](order-states.md#pickup-expiry)    |
| `PickupReminder`: cron that queues the pickup reminder email                  | [`pickup-reminder.service.ts`](../../../apps/api/src/orders/pickup-reminder.service.ts)                                                                | [States and transitions](order-states.md#pickup-reminder)  |
| `PaymentExpiry`: cron that cancels unpaid online orders                       | [`payment-expiry.service.ts`](../../../apps/api/src/orders/payment-expiry.service.ts)                                                                  | [States and transitions](order-states.md#payment-expiry)   |
| `OrderUpdater`: the only writer of the amounts; `recalculateOrder` (pure)     | [`order-updater.service.ts`](../../../apps/api/src/orders/order-updater.service.ts), [`order-totals.ts`](../../../apps/api/src/orders/order-totals.ts) | [States and transitions](order-states.md#orderupdater)     |
| Table `state_changes`, `StateChanges`: history of every transition            | [`state-changes/`](../../../apps/api/src/state-changes/)                                                                                               | [States and transitions](order-states.md#state-history)    |
| Counter sale: `createPosSale`, `findPosSale`, event `sell`                    | [`orders.service.ts`](../../../apps/api/src/orders/orders.service.ts)                                                                                  | [Orders](orders.md#counter-sales-pos)                      |
| `ReturnsService`: authorize, receive and cancel returns; endpoints `/returns` | [`returns.service.ts`](../../../apps/api/src/orders/returns.service.ts), [`returns.controller.ts`](../../../apps/api/src/orders/returns.controller.ts) | [Returns](returns.md)                                      |
| Pure return planner and the return state machine                              | [`return-plan.ts`](../../../apps/api/src/orders/return-plan.ts), [`return-state-machine.ts`](../../../apps/api/src/orders/return-state-machine.ts)     | [Returns](returns.md#decisions-per-item)                   |
| `orderSearchCondition`: the staff search `?q=`                                | [`order-search.ts`](../../../apps/api/src/orders/order-search.ts)                                                                                      | [Orders](orders.md#staff-search)                           |
| Endpoints `/orders`                                                           | [`orders.controller.ts`](../../../apps/api/src/orders/orders.controller.ts)                                                                            | [Orders](orders.md#endpoints)                              |

Tests: [`return-plan.spec.ts`](../../../apps/api/src/orders/return-plan.spec.ts), [`returns.e2e-spec.ts`](../../../apps/api/test/returns.e2e-spec.ts), [`order-snapshot.spec.ts`](../../../apps/api/src/orders/order-snapshot.spec.ts), [`order-totals.spec.ts`](../../../apps/api/src/orders/order-totals.spec.ts), [`order-state-machine.spec.ts`](../../../apps/api/src/orders/order-state-machine.spec.ts), [`orders.e2e-spec.ts`](../../../apps/api/test/orders.e2e-spec.ts), [`order-updater.e2e-spec.ts`](../../../apps/api/test/order-updater.e2e-spec.ts).

## How it fits together

```mermaid
flowchart LR
  web[storefront checkout<br/>STF-03] -- X-Cart-Token or<br/>X-Customer-Token --> ctl[OrdersController]
  guest[guest status page] -- X-Order-Token --> ctl
  admin[staff] -- session, orders:read / fulfil / cancel --> ctl
  ctl --> svc[OrdersService]
  svc -->|checkout / complete in one tx| cart[CartService]
  cart -->|quote| pr[PriceCalculator]
  svc -->|variantSummaries| cat[CatalogService]
  svc -->|transition| tr[OrderTransitions]
  tr -->|shipment event, same tx| ful[ShipmentsService<br/>fulfillment]
  tr --> db
  svc -->|create shipment, delivery options| ful
  svc -->|calculate with shipping adjustment| pr[PriceCalculator]
  svc --> db[(orders, order_items,<br/>order_adjustments)]
```

## Rules

- An order is created only from a cart, in the cart's checkout transaction (`CartService.checkout` → write → `complete`).
- Placing writes the initial totals from the `PriceCalculator` quote computed in that transaction. After that only `OrderUpdater` writes the amounts (items, adjustments, totals, `payment_total`), recomputing them from the rows with `calculatePrice`; `OrderTransitions` calls it when a payment is recorded (rule §8.8 in [CLAUDE.md](../../../CLAUDE.md)).
- The internal `id` is never shown: customers and staff see `number`, the guest link carries `token`.
- Placing initialises the states (`placed`, `pending`, `pending`) and creates the order's [shipment](../fulfillment/shipments.md); after that only `OrderTransitions` changes the states, through the [state machines](order-states.md#states), never a direct `UPDATE`. It moves the shipment in the same transaction.
- Placing takes `paymentMethod`: an `in_store` order (pickup only) is confirmed at once, an `online` one waits for its payment at most 15 minutes, then `PaymentExpiry` cancels it. `OrderTransitions` is the only writer of `payment_state`; `payment_total` comes from `OrderUpdater`.
- Placing reserves the stock in the same transaction; `cancel` and `expire_pickup` release it; the sale is posted when the goods leave the store ([Reservations](../inventory/reservations.md)).
- Goods come back only through a [return](returns.md): created for an `in_delivery` or `completed` order, received once; receiving posts the stock movements and, when every piece is back, applies the system event `return` (state `returned`). `ReturnsService` is the only writer of the return's state; the quantity limit per line is checked under the order's row lock.
- Staff reads require `orders:read`, transitions `orders:fulfil`, cancelling `orders:cancel`, returns `orders:return`; all are limited to the user's locations; costs need `inventory:costs`.

## Not yet

- A staff endpoint to add a discount or a charge to a placed order (no roadmap feature yet; it will call `OrderUpdater`). The payment state when a total changes after payment (no feature yet).
- Payments and payment method: PAY-01. Recipient and card message are done (FUL-04, [Shipments](../fulfillment/shipments.md#recipient-and-card)). Delivery cost and zones are done (FUL-02, [Delivery zones](../fulfillment/delivery-zones.md)), and so are courier delivery slots (FUL-03, [Delivery slots](../fulfillment/delivery-slots.md#order-placement): `slotStart` in `POST /orders`). Shipments themselves: [Fulfillment](../fulfillment/README.md).
- Exchanges. Refunds are done ([Refunds](../payments/refunds.md)). Other limits of returns: [Returns](returns.md#not-done-yet).
- Outbox events on placement and on transitions (first consumers: NTF-02, POS-03); seed orders.

Staff guides: [Find and follow an order](guides/orders-screen.md), [Process a return](guides/returns.md). See also: [Journal](journal.md).
