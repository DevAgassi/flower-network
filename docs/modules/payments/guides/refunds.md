---
title: Refund a customer
module: payments
kind: guide
audience: [admin, owner]
---

# Refund a customer

Open **Refunds** in the menu. Only the owner and admins can refund; florists and couriers can see refunds but not create them. The page has three views: **Refunds** (the list), **Refund due** (orders that still owe the customer money) and **Returns awaiting a refund** (received returns the customer has not been paid for).

A refund sends money back for **one payment**, the way it came. An online payment goes back to the customer's card through the payment provider. A payment made at the counter goes back at the counter: cash from the drawer, a card payment on the shop's card terminal. Online money never goes back in cash.

## Refund a received return

1. Open the return on the **Returns** page. The return must be **Received**.
2. Press **Refund** in the **Refunds** block. The form opens with the order and the return filled in.
3. Choose the payment, check the amount and press **Refund**.

The form shows the most you can refund for **this return**: the value of its goods, minus what was already refunded for it (and never more than is left of the payment). Shipping is not part of it. Refund part of it first and the rest later if you need to. In the return picker each return shows what is left (for example "RA-12 · 20.00 left"); a return with nothing left cannot be chosen.

## Work the queue of returns

1. Open **Refunds** and switch to **Returns awaiting a refund**. It lists received returns that still wait for money: the return, the order, the store, when it was received, its value, what was refunded and what is **due**.
2. Press **Refund** on a row. The form opens with the order and the return filled in. Choose the payment and press **Refund** (see above).
3. If the customer will not be paid back, open the return on the **Returns** page and press **Close without refund**. Write the reason in the required note and confirm. The return leaves the queue, and the page shows who closed it and why.

Closing a return only removes it from the queue. If you change your mind, you can still refund it later. A return leaves the queue by itself when it is refunded in full. Only the owner and admins can close a return without a refund.

## Refund a cancelled order or a double payment

1. Open **Refunds** and switch to **Refund due**. It lists cancelled or expired orders that were paid and not refunded in full, and orders paid for more than they cost.
2. Press **Refund** on the order. Choose the reason:
   - **Order cancelled**: the order was cancelled or its pickup expired after the customer paid. You can refund everything that is left of the payment.
   - **Overpayment**: the customer paid twice. You can refund the surplus only; the order stays paid.
3. Press **Refund**.

## Compensation

Use **Compensation** for a complaint without a return (wilted flowers the customer keeps, a delivery fee after a failed delivery). It works only for a **Completed** or **Returned** order, and the **Note** is required: say why. To start from nothing, press **New refund**, enter the order number and press **Find order**.

## Refund at the counter

A refund of a counter payment needs the store's **open cash shift** (see [Cash shifts](../../pos/guides/cash-shifts.md)). Without one, open a shift first.

- **Cash:** the cash paid out is rounded by the rule of the open shift, as for a sale (for example a refund of 61.73 is paid out as 61.50). After the refund the page shows **Pay out in cash** with the amount: give the customer that amount from the drawer. The payout cannot be more than the expected cash in the drawer, and it lowers the expected cash. An amount that rounds to zero cannot be refunded in cash.
- **Card:** make the refund on the shop's card terminal. The app only records it, and the shift report lists it.

## If the provider does not answer

Sometimes the provider does not answer: the page says the refund is **Pending**. The money may or may not have gone back. Do not press **Refund** again: a pending refund already counts against the limits, so it cannot be sent twice.

A refund through **monobank** or **WayForPay** usually settles by itself: the app asks again every five minutes. Wait about ten minutes and open the refund again.

WayForPay pays refunds from the shop's balance with it. If the balance is too low, the refund waits there until there is enough money, and stays **Pending** here. Do not resolve it while the merchant cabinet shows it in processing.

If the refund is still **Pending**, or the payment was made through LiqPay:

1. Open the pending refund (a link is shown in the message, or find it in the list with **State** = Pending).
2. Check the refund in the merchant cabinet of the provider that took the payment (LiqPay, monobank or WayForPay).
3. Press **Resolve**, choose **The money went back** or **The money did not go back**, write a note about what you checked, and press **Resolve**.

You can resolve a refund once. If the money did not go back, the limit is free again and you can refund anew.

## What you see

The list shows the number (for example RF-42), the order, the amount, the reason, the method and the **State**: **Pending**, **Completed** or **Failed**. Narrow it by **State**, **Location** or order number. Staff who work at some stores only see the refunds of those stores.

The customer is not notified by the app: tell the customer yourself. A refund at the counter gets a return receipt on the store's cash register ([Fiscal documents](../../fiscal/guides/fiscal-documents.md)); an online refund does not get one yet.
