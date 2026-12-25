---
title: Sell at the counter
module: pos
kind: guide
audience: [owner, admin, florist]
---

# Sell at the counter

Open **POS** in the menu. Use it when a customer takes goods from the shelf and pays at once. The sale takes the goods off the stock of your store and counts in its revenue. You need the permission to sell; couriers do not have it. Selling needs an open cash shift of the store: see [Cash shifts](cash-shifts.md).

## Choose the store

1. At the top, find **Store**. If you work in one store, its name is shown and chosen for you.
2. If you can sell in several stores, pick one from the list. Only stores are listed, not warehouses.
3. The store stays in the address of the page. Changing the store clears the ticket.

## Build the ticket

1. Type a name or an article number (SKU) in **Search by name or SKU**. The list shows the name, the SKU, the price and **Available** pieces. Nothing typed lists all products.
2. Press **Enter** to look up what you typed. This is what a barcode scanner does after it types the SKU. If exactly this SKU is found, or only one product matches, it goes on the ticket at once and the field is cleared.
3. Or click a product in the list to add one piece. Click again to add more. A product that is **Out of stock** cannot be added, and you cannot add more than is available.
4. In the **Ticket**, press **+** or **−** to change the pieces, or **×** to remove a line. The **Total** is shown under the lines.
5. If a line has more pieces than the store has, a red message names the product and its available pieces. Reduce the quantity before you sell. This also counts the components of bouquets on the ticket.
6. Press **Show more** under the list when there are more products.

## Sell a custom bouquet

Use this when you build a bouquet for the customer from what is in the store.

1. Press **Custom bouquet** above the ticket. The bouquet builder opens next to the ticket.
2. In **Bouquet name**, keep "Custom bouquet" or type your own name. It is printed on the receipt.
3. Type in **Add flowers and materials** and click a product to add it to the bouquet. The list shows only plain items: a ready bouquet or a kit cannot be a part of a bouquet.
4. Under **Components**, press **+** or **−** to change the pieces of each component per bouquet, or **×** to remove it. The line shows **Not enough stock: available** a number when the store has less than you took. The count includes the rest of the ticket, so the same flower in a plain line is not counted twice.
5. The **Bouquet price** is shown as you build: it is the sum of the prices of the components. Under **Number of bouquets** set how many identical bouquets you make.
6. In **Florist fee per bouquet** you may enter the price of your work on one bouquet. It is added to the price; leave it empty for no fee.
7. Press **Add to ticket**. The bouquet is one line of the ticket with its components listed under it. Press **Cancel** to close the builder without adding it.
8. To change a bouquet, press **Edit** on its line, change it and press **Save changes**. To remove it, press **×** on its line.

The ticket may have plain products and bouquets together. The price of the components cannot be edited by hand: use the fee or a discount. The sale takes the components off the stock; the **Sale completed** panel lists the bouquet with its components.

## Give a discount

1. Press **Discount** under a line of the ticket, or **Discount on the ticket** under all lines.
2. Choose **Percent** or **Amount** and enter it. An amount is taken off the whole line or ticket, not off each piece.
3. Choose the **Reason**. For **Other reason** write a note. The reason is saved with the order.
4. Press **Apply**. The ticket shows the goods, the discounts and the new **Total**. To take the discount back, open it again and press **Remove discount**.

All discounts of a ticket together may take off only a part of it (10% unless the owner set another limit). Above that a message says that a manager has to approve:

1. Press **Ask a manager**.
2. The manager enters their own email and password and presses **Approve**. You stay signed in.
3. The screen shows who approved and up to what percent. Complete the sale within 10 minutes. The approval is for one sale; if you raise the discount above the approved percent, ask again.

An owner or an administrator who sells gives any discount without this step.

A ticket cannot be discounted to zero. To give goods away, write them off.

## Use a promo code

1. Ask the customer for the code, type it in **Promo code** and press **Apply**. Upper or lower case does not matter.
2. If the code works, the discount is shown above the total. If not, a red message says why: for example, it is over, used up, or not for this store. Press **Remove code** to sell without it.

A promo code and a discount do not go together on one ticket: remove one to use the other. A florist fee is never discounted by a code.

## Take the payment

1. Under **Payment** choose **Cash** or **Card**. Card means the shop's bank terminal: take the payment on the terminal first.
2. For cash, when the network rounds cash (see [Cash rounding](#cash-rounding)), the screen shows **To pay in cash** under the total, with the **rounding**. Take that amount, not the total.
3. For cash you may enter the amount in **Received from the customer**, for example `200` or `125.50`. The screen shows the **Change** from the amount to pay in cash, or **Short by** an amount when it is not enough. This is only a help: it is not saved.
4. Press **Complete sale**.

### Cash rounding

Ukraine is withdrawing its small coins, so a purchase paid in cash is rounded to the smallest coin still in use. Since 1 October 2025 that coin is 50 kopecks: 1–24 kopecks go down to 00, 25–49 up to 50, 51–74 down to 50, and 75–99 up to the next hryvnia. For example, 123.45 is paid as 123.50 and 123.20 as 123.00. A card is never rounded. The receipt and the cash shift record the exact total and the rounding apart. The owner sets the rounding in the settings, and it applies from the next cash shift.

## After the sale

The **Sale completed** panel shows the order number, the lines, the total, how it was paid and the change for cash. Give the customer the goods and the change. Press **New sale** for the next customer.

## When something goes wrong

- **The price changed:** a message shows the new total next to the one on the ticket. Nothing is sold yet. Tell the customer, then press **Sell for** the new total. If the customer declines, change or clear the ticket.
- **The amount to pay in cash changed:** the rounding of the shift is not what the screen showed, for example because a new shift opened with another rule. The message shows the new amounts. Nothing is sold yet. Confirm as for a changed price.
- **The discount is above the limit, and there is no valid approval:** the approval is older than 10 minutes or was used. Nothing is sold. Ask the manager to approve again.
- **The promo code no longer applies:** someone used it up or it ended while you worked. The reason is next to the code. Remove it or tell the customer the new total.
- **This amount cannot be paid in cash:** a total under 0.25 rounds to zero in cash. Take the card.
- **Not enough stock:** a message lists the products and the pieces that are available now. For a bouquet it names the components that are short. The ticket is updated to those numbers. Reduce the quantity or remove the line, then press **Complete sale** again.
- **The sale could not be completed (connection lost):** the ticket is kept. Check the connection and press **Complete sale** again. Pressing it twice never sells twice: the same ticket makes one sale.
- **A product is missing from the list:** the counter sells only what the online shop sells and what has a price. Ask an administrator to check the product and its price.
- **The store has no open shift:** the sale is refused, with the message "The store has no open shift. Reload the page." or "The sale was not made: the store has no open shift". The ticket is kept. Open a shift as described in [Cash shifts](cash-shifts.md#open-a-shift), then press **Complete sale** again.
