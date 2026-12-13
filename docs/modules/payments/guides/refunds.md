---
title: Refund a customer
module: payments
kind: guide
audience: [admin, owner]
---

# Refund a customer

Open **Refunds** in the menu. Only the owner and admins can refund; florists and couriers can see refunds but not create them. The page has two views: **Refunds** (the list) and **Refund due** (orders that still owe the customer money).

A refund sends money back for **one payment**, the way it came. An online payment goes back to the customer's card through the payment provider. A payment made at the counter goes back at the counter: cash from the drawer, a card payment on the shop's card terminal. Online money never goes back in cash.

## Refund a received return

1. Open the return on the **Returns** page. The return must be **Received**.
2. Press **Refund** in the **Refunds** block. The form opens with the order and the return filled in.
3. Choose the payment, check the amount and press **Refund**.

The form shows the most you can refund: the value of the goods that came back, minus what was refunded for earlier returns. Shipping is not part of it. Refund part of it first and the rest later if you need to.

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

1. Open the pending refund (a link is shown in the message, or find it in the list with **State** = Pending).
2. Check the refund in the provider's merchant cabinet (LiqPay).
3. Press **Resolve**, choose **The money went back** or **The money did not go back**, write a note about what you checked, and press **Resolve**.

You can resolve a refund once. If the money did not go back, the limit is free again and you can refund anew.

## What you see

The list shows the number (for example RF-42), the order, the amount, the reason, the method and the **State**: **Pending**, **Completed** or **Failed**. Narrow it by **State**, **Location** or order number. Staff who work at some stores only see the refunds of those stores.

The customer is not notified by the app: tell the customer yourself. A refund at the counter gets a return receipt on the store's cash register ([Fiscal documents](../../fiscal/guides/fiscal-documents.md)); an online refund does not get one yet.
