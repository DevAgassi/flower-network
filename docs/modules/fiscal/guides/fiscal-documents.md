---
title: Fiscal documents
module: fiscal
kind: guide
audience: [owner, admin, florist]
---

# Fiscal documents

Open **Fiscal documents** in the menu. The page lists what the app sent to the software cash registers (PRRO): the register of each store's counter and the **online register** of the whole network. Florists see their own stores; the owner and admins see every store.

You do not create fiscal documents by hand. The app records one for every money operation at the counter and for every online card payment and refund. The **Register** column tells which register a document belongs to: a store's counter or the online register.

At the counter:

| You did                                                             | Document        |
| ------------------------------------------------------------------- | --------------- |
| Opened the cash shift                                               | Shift open      |
| Sold at the counter or handed over a pickup order paid in the store | Sale receipt    |
| Refunded at the counter                                             | Return receipt  |
| Cash in, cash out                                                   | Service receipt |
| Closed the cash shift                                               | Z-report        |

Online (the online register):

| What happened                                    | Document       |
| ------------------------------------------------ | -------------- |
| An online card payment was completed             | Sale receipt   |
| An online refund was completed                   | Return receipt |
| The first receipt of a day (or after a Z-report) | Shift open     |
| The business day ended (or 23 hours passed)      | Z-report       |

The online register has no cash drawer, so the app opens and closes its shifts itself. Its documents show **Online register** instead of a cash shift. A receipt is listed under the order's store; shift open and Z-report belong to no store, so only the owner and admins see them. When an online receipt is registered, the customer gets a copy by email, if the order has an email.

Only shifts opened while fiscalization is on get counter documents; online documents are recorded only while fiscalization is on. With the test stand-in provider the numbers start with `STUB-` and are not real fiscal receipts; with Checkbox they are real ([connect Checkbox](connecting-checkbox.md)).

## States

- **Registered**: the register accepted it and gave it a fiscal number.
- **Pending**: not accepted yet. The app keeps trying on its own; the next documents of the same store wait so the order stays right. The error and the number of attempts are shown. Selling, refunding and closing the shift keep working meanwhile.
- **Failed**: the register refused the document. Tell the owner: it has to be sorted out with the register provider.

## Find the documents you need

- Of one shift: on the cash shift page press **Fiscal documents of this shift**.
- Of one order: on a refund page press **Fiscal receipts of this order**.
- Online or counter only: filter by **Register**.
- Problems: filter by state **Pending** or **Failed**.

Open a document to see its lines (goods, quantities, amounts) and, for a return, the sale it returns. An online document also shows the payment provider and its reference of the payment or refund.
