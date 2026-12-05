---
title: Work the order queue
module: pos
kind: guide
audience: [owner, admin, florist]
---

# Work the order queue

Use this to see the online orders of your store and move them from "new" to the customer: assemble the bouquet, make it ready for pickup or give it to the courier. Open **POS** in the menu and choose the **Orders** tab (Замовлення). You need the permission to sell; couriers do not have it. No cash shift is needed, no money is taken here.

## See the orders

1. Choose the store at the top, as in [Sell at the counter](quick-sale.md#choose-the-store).
2. Open the **Orders** tab. The number in the tab is how many new orders wait.
3. The orders are in three groups, the oldest first: **New**, **Assembling** and **With courier**. Each row shows the order number, **Pickup** or **Courier** (with the delivery time window), the buyer or the recipient, the number of lines and when it was placed. **Overdue** means the courier time window has passed.
4. Click an order. The card shows its lines, the recipient, the card message and, for a courier order, the address. **Anonymous** means the recipient must not be told who sent the bouquet.

An order appears in **New** only after it is paid (or placed in the store as a pickup). You do not need to reload: the list updates itself, and a short notice **New order** shows on any tab.

## Pickup order

1. In **New**, open the order and press **Start assembly**. It moves to **Assembling**.
2. Assemble the bouquet. Press **Ready for pickup**. The order leaves the queue and shows in the **Pickups** tab.
3. When the customer comes, hand it over as described in [Hand over a pickup order](pickup-handover.md).

## Courier order

1. In **New**, press **Start assembly**.
2. Assemble the bouquet. Press **Hand to courier** when the courier takes it. The order moves to **With courier** and the goods leave the stock.
3. When the courier reports the delivery, press **Delivered**. The order is closed and leaves the queue.

## The live status

A line shows **Live** when the screen follows the store, and **Reconnecting...** when the connection to the server is lost. While reconnecting, new orders may not appear at once. The screen connects again by itself and then reloads the list; if it stays on **Reconnecting...** for a few minutes, reload the page and tell an administrator.

Several screens of the same store can be open at once; each sees every step without a reload.

## When something goes wrong

- **Someone else moved this order first. It was reloaded:** a colleague already did this step, or the order changed (for example it was cancelled). Look at the status in the card and carry on from there. Nothing was done twice.
- **The step was not done. The order was reloaded:** the server did not answer or refused the step. Check the status before you try again.
- **Nothing to do here: the order has left the queue:** the order is already ready, handed over, delivered or cancelled.
- **The list is empty:** there are no paid online orders for this store right now, or you chose another store.
- **Cancel an order:** this screen does not cancel orders. Ask an owner or an administrator.
