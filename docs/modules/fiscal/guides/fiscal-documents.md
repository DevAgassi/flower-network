---
title: Fiscal documents
module: fiscal
kind: guide
audience: [owner, admin, florist]
---

# Fiscal documents

Open **Fiscal documents** in the menu. The page lists what the app sent to the software cash register (PRRO) of each store. Florists see their own stores; the owner and admins see every store.

You do not create fiscal documents by hand. The app records one for every money operation at the counter:

| You did                                                             | Document        |
| ------------------------------------------------------------------- | --------------- |
| Opened the cash shift                                               | Shift open      |
| Sold at the counter or handed over a pickup order paid in the store | Sale receipt    |
| Refunded at the counter                                             | Return receipt  |
| Cash in, cash out                                                   | Service receipt |
| Closed the cash shift                                               | Z-report        |

Only shifts opened while fiscalization is on get documents. Right now the register is a **test stand-in**: its numbers start with `STUB-` and are not real fiscal receipts.

## States

- **Registered**: the register accepted it and gave it a fiscal number.
- **Pending**: not accepted yet. The app keeps trying on its own; the next documents of the same store wait so the order stays right. The error and the number of attempts are shown. Selling, refunding and closing the shift keep working meanwhile.
- **Failed**: the register refused the document. Tell the owner: it has to be sorted out with the register provider.

## Find the documents you need

- Of one shift: on the cash shift page press **Fiscal documents of this shift**.
- Of one order: on a refund page press **Fiscal receipts of this order**.
- Problems: filter by state **Pending** or **Failed**.

Open a document to see its lines (goods, quantities, amounts) and, for a return, the sale it returns.
