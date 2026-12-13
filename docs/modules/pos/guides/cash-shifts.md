---
title: Cash shifts
module: pos
kind: guide
audience: [owner, admin, florist]
---

# Cash shifts

A shift is the working period of the cash drawer of one store. You open it at the start of the day and close it in the evening. In between, the system adds up every counter sale and every cash movement, so at closing it knows how much cash the drawer should hold. You need the permission to manage shifts; couriers do not have it.

There is one open shift per store. Several florists sell in the same shift.

## Open a shift

1. Open **POS** in the menu and choose the **Store**. Without an open shift the **Cash shift** panel says "No open shift at this store".
2. Count the cash in the drawer. **Opening cash** is filled in from the count of the last closed shift: check it against the drawer and correct it if it differs.
3. Press **Open shift**. The panel now shows who opened the shift and the **Expected cash**.

Selling is possible only in an open shift, for cash and for card. If nobody on your team may manage shifts, ask an owner or an administrator to open it.

## Cash in and cash out

Use these for money that moves in or out of the drawer outside sales.

1. In the **Cash shift** panel press **Cash in** (for example change brought in) or **Cash out** (for example a collection for the bank, or a small expense).
2. Enter the **Amount**, such as `200` or `125.50`, and the **Reason** (up to 200 characters). The reason is required.
3. Press **Save**.

A cash out cannot be larger than the **Expected cash**: the drawer cannot hold less than nothing.

## Check the totals during the day (X-report)

Press **Show report** to see **Current totals (X-report)**: **Opening cash**, **Cash payments**, **Card payments**, **Cash in**, **Cash out** and **Expected cash**. Card payments are listed but do not change the cash in the drawer. When the network rounds cash, the report also shows the **Cash rounding** of the shift and the **Cash rounding of payments** and **of refunds**: what customers paid or got above (+) or below (−) the exact amounts. The expected cash includes them. The shift keeps the rounding rule it opened with, even if the owner changes the setting during the day. The shift stays open. Press **Hide report** to close the report.

## Close a shift

1. Count the cash in the drawer.
2. In the **Cash shift** panel press **Close shift**.
3. Enter the **Counted cash**. If it does not match the expected cash, write why in **Note (optional)** (up to 500 characters).
4. Press **Close shift**.

The panel shows **Shift closed** with the **Shift report (Z-report)**. It never changes afterwards. The **Difference** is the counted cash minus the expected cash:

- **shortage**: there is less cash than expected;
- **surplus**: there is more cash than expected;
- **no difference**: the count matches.

To start the next shift press **Open new shift**.

## A shift left open from an earlier day

If a shift was not closed in the evening, the panel warns: "This shift was opened on an earlier day. Close it and open a new one." The shift stays open and you can still sell in it, but the totals mix two days. Close it first (count the drawer as it is now), then open a new shift.

## Shift history

Open **Shifts** in the menu. The table lists the shifts of your stores, newest first, with the opening, **Expected**, **Counted** and **Difference** of each. Filter by **Store** and by **State** (**Open** or **Closed**). Florists see only their own stores.

Click a shift to see its page. It shows who opened and closed it, the **Shift report (Z-report)** (or the **Current totals (X-report)** for an open shift) and the table of **Operations**: every sale, cash in and cash out with the time, the amount, the reason, the order and the person. Owners and administrators use this page to check differences.

A shift of a store that was closed down can still be closed on its page with **Close shift**.

## When something goes wrong

- **Cash out is too large:** a message says how much the drawer should hold. Check the amount. If the drawer really holds more, do not add a cash in to make the numbers fit: take out what the record allows and tell an administrator. The surplus shows as a difference when the shift is closed.
- **The shift was closed by a colleague meanwhile:** a message says "This shift is already closed" or "The store has no open shift. Reload the page." Reload the page, then open a new shift if you still need to sell.
- **A shift is already open:** a message says "A shift is already open at this store". Someone opened it a moment before you. Reload the page and work in that shift.
- **Connection lost on cash in or cash out:** the message says the operation may have been saved. Press **Save** again: the system finds the earlier record and does not record it twice.
- **Connection lost on open or close:** check the connection and press the button again. If the shift was already opened or closed, the screen shows its current state.
- **A sale is refused because the store has no open shift:** open a shift and sell again. The ticket is kept.
