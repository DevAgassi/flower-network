---
title: Process a return
module: orders
kind: guide
audience: [florist, admin, owner]
---

# Process a return

Open **Returns** in the menu. A return records goods that come back from an order and what happens to them. It starts as **Authorized**: nothing changes in the stock until you **receive** it, when the goods are really back in the shop. The list shows the return number (for example RA-42), **Status**, the order, **Reason** and the number of lines. Narrow it with **Status**, **Location** or the order number; press **Clear filters** to see everything.

A return can be made only for an order that has left the shop: **Out for delivery** or **Completed**. An order that is still being prepared is cancelled, not returned.

## Choose what happens to each line

Each line of a return has a **Decision**:

- **Restock**: the item goes back on the shelf. Use it for goods that are fine: an unused vase, a card, a ready-made bouquet that is untouched. It is booked at the cost it was sold at. A bouquet assembled to order or a custom bouquet cannot be restocked: it was put together and cannot be taken apart.
- **Write off**: the goods come back and are thrown away. Use it for wilted or damaged flowers and for a bouquet that came back from a failed delivery. The stock is unchanged, and the loss is recorded with its cost, tied to the order.
- **Not returned**: the goods stay with the customer, or the customer throws them away. No stock moves. Use it for a complaint where the customer keeps the bouquet and only the money question remains.

Choose the **Reason** of the return:

- **Quality**: wilted or poor flowers.
- **Damaged**: broken in delivery.
- **Wrong item**: not what was ordered.
- **Delivery failed**: nobody took the courier delivery.
- **Changed mind**: the customer does not want it.
- **Other**: anything else. Explain it in the **Note**.

## Failed courier delivery

1. The courier brings the bouquet back to the shop.
2. Press **New return** and enter the order number.
3. Choose the reason **Delivery failed**.
4. Set every line to its full quantity. Choose **Write off** for flowers that did not survive the trip, **Restock** only for goods that are untouched.
5. Press **Create return**, then press **Receive** on the return that opens.

When every piece of the order is back, the order becomes **Returned** and leaves the order queue. Paying the customer back is a separate step: see [Refund a customer](../../payments/guides/refunds.md). A received return has a **Refund** button for owners and admins.

## A complaint without goods

A customer calls: the bouquet wilted, and they keep or have thrown it away.

1. Press **New return**, enter the order number and choose the reason **Quality**.
2. Add the line, enter the quantity and choose **Not returned**.
3. Press **Create return** and **Receive** it. The order stays as it is, because no piece came back.

## Create a return

1. Press **New return**. The button is shown only to staff who may process returns.
2. Enter the **Order number** and press **Find order**. Orders that cannot be returned are refused with a message.
3. Choose the **Reason**. Enter a **Note** when needed; it is required for **Other**.
4. For each line that comes back, enter the **Quantity** and choose the **Decision**. A line has one decision in the form; to split it (for example 2 pieces to restock and 1 to write off), create a second return for the rest. A line can never return more pieces than were bought, counting the other returns of the same order.
5. Press **Create return**. The return is **Authorized**.

## Change, receive and cancel

1. To change an authorized return, open it, edit the reason, the note or the lines and press **Save changes**. The lines you save replace the old ones.
2. When the goods are back, open the return and press **Receive** and confirm. The stock is booked at once. A received return cannot be changed or cancelled. Pressing **Receive** again does nothing.
3. To drop a return that will not happen, press **Cancel return** and confirm. No stock changes and this cannot be undone.

## Finished returns

Received and cancelled returns open read-only. A received return shows when it was received. The owner and admin also see the **Cost** of each line and the **Total cost** of the return. Florists do not see costs.

## Messages you may see

- **The order cannot be returned.** The order is not **Out for delivery** or **Completed**. Check the number.
- **Unknown order.** No order has this number. Check it and try again.
- **More pieces than are still open.** A line asks for more than was bought, or other returns of the order already took the pieces. Lower the quantity.
- **Only a stocked line can be restocked.** The line is a bouquet assembled to order or a custom bouquet. Choose **Write off** or **Not returned**.
- **Write a note.** The reason **Other** needs a note.
- **The location is archived.** The shop is closed in the system. Ask the owner.
- **You are not allowed to do this.** Your role or location does not allow it. Ask the owner.
