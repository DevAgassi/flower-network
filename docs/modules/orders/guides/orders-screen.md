---
title: Find and follow an order
module: orders
kind: guide
audience: [owner, admin, florist]
---

# Find and follow an order

Open **Orders** in the menu. It lists every order of your stores, newest first: orders from the website and counter sales. The owner and administrators see all stores, a florist sees the stores they work at.

## Find an order

- Type in the search box and press Enter: a part of the order number, or of the buyer's name or email. Capital letters do not matter.
- Type at least 3 digits, without letters, to search by the buyer's phone. Spaces, `+` and dashes are ignored, so `050 123` finds `+38 (050) 123-45-67`.
- Narrow the list by store, state and channel (**Online** or **Counter**). **Clear filters** shows everything again.
- The search and the filters are kept in the address of the page, so you can send the link to a colleague.

The search looks at the buyer. To find a ready pickup by the name of the person who collects it, use the **Pickups** tab of the counter.

Order numbers on the customer, return, refund, fiscal and shift screens open the same page.

## Read an order

- **The top**: state, payment, store, and the buyer's contacts. For an owner or administrator there is a link to the customer account. A guest order has **Find by email** instead: the buyer may have an account anyway.
- **Delivery**: pickup or courier, the address and the time, the recipient, the card message, and whether the order is anonymous. Do not tell the recipient of an anonymous order who sent it.
- **Lines** and totals. Only the owner and administrators see the cost, and only after the goods have left the store.
- **Payments**, **Refunds** and **Returns** of the order.
- **History**: every step, when it was made and by whom. **System** means it happened by itself, for example the payment came in or the pickup time ran out.

## Move the order on

One button shows the next step:

| State            | Pickup                    | Courier         |
| ---------------- | ------------------------- | --------------- |
| New              | Start assembly            | Start assembly  |
| Assembling       | Ready for pickup          | Hand to courier |
| Ready for pickup | Complete, if already paid | —               |
| With courier     | —                         | Complete        |

- An order that is **Awaiting payment** has no button: it is confirmed by itself once the customer pays.
- A pickup that is not paid yet is handed over at the counter, together with the payment: press **Open the counter** and follow [Hand over a pickup order](../../pos/guides/pickup-handover.md).

For the daily work of one store the counter is faster: it shows only the orders to work on and updates by itself, see [Work the order queue](../../pos/guides/order-queue.md).

## Cancel an order

Only the owner and administrators can cancel, and only until the goods leave the store.

1. Press **Cancel order** and confirm. The goods go back on sale. This cannot be undone.
2. If the order was paid, the money does not go back by itself. The page says that a refund is due: press **New refund**, see [Refund a customer](../../payments/guides/refunds.md).

An order that is with the courier or completed is not cancelled: press **New return**, see [Process a return](returns.md).

## Messages you may see

- **"The order has changed meanwhile, so the step was not done."** A colleague was faster. The page already shows the current state.
- **"The store does not hold enough stock for this order..."** The shelf holds less than the order needs. Check the stock of its lines, for example with a stock count, then try again.
- **"The server did not answer..."** The step may be done or not. Look at the state on the page before you try again.
- **"Page not found"** after opening a link to an order. The number is wrong, or the order belongs to a store you do not work at.
- **"The order holds no payment, so it cannot be completed."** The money has been returned in full. Record a return if the goods come back.
