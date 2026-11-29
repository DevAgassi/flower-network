---
title: Move goods between locations
module: inventory
kind: guide
audience: [florist, admin, owner]
---

# Move goods between locations

Open **Stock transfers** in the menu. A transfer moves goods from one location (the sender) to another (the receiver). It starts as a **Draft**; the stock leaves the sender only when you **ship** it. The list shows **Number**, **Status**, **From → to**, **Lines**, **Shipped**, **Received** and, for the owner and admin, **Loss cost**. Narrow it with **Status** or **Location** (either end); press **Clear filters** to see everything. The status **Received** means "awaiting review".

## Create and ship (sender)

1. Press **New transfer**. The button is shown only to staff who may move goods.
2. Choose **From**: one of your locations. Choose **To**: any other active location.
3. Optionally enter a **Note**.
4. Press **Add product**, search by product name and pick a variant. Enter the **Quantity**: a whole number of pieces. Use the bin button of a row to drop a line.
5. Press **Save draft**.
6. To change a draft, open it, edit and press **Save changes**. The page says "Saved."
7. Save any changes, then press **Ship** and confirm. The pieces leave the sender's stock and the transfer can no longer be changed.

After shipping, the transfer is **Shipped** ("in transit"): neither location can sell the pieces.

## Receive (receiver)

1. Open the shipped transfer at the receiving location.
2. The form lists each line with **Received** filled in with the sent quantity. Change it to what really arrived: from 0 up to the sent quantity. **Missing** is calculated for you.
3. Press **Receive**. The confirmation lists every missing piece, for example "Red rose 60 cm (ROSE-60): 2 missing".
4. Confirm.

If everything arrived, the transfer is closed at once and the stock is added to your location. If something is missing, the arrived pieces are added, the transfer becomes **Received** ("awaiting review") and the missing pieces are booked as a loss.

## Review and close (owner and admin)

1. Open a transfer that is awaiting review (filter the list by that status).
2. Check the missing pieces. The owner and admin also see the **Loss cost**.
3. Press **Close transfer**, add a note if you want, and confirm. No stock moves.

## Cancel a draft

Open the draft, press **Cancel transfer** and confirm. No stock moves and this cannot be undone. A shipped transfer cannot be cancelled.

## Finished transfers

Closed and cancelled transfers open read-only: the lines with **Sent**, **Received** and **Missing**, the dates of each step and the closing note. If you are not at the sender or the receiver, or may not move goods, every transfer opens read-only. A transfer appears in the [stock](stock.md) movements of both locations.

## Messages you may see

- **"The transfer was rejected. Check that both locations are active and different, and that every product can hold stock."** Pick two different active locations and replace a product that cannot hold stock.
- **"Red rose 60 cm (ROSE-60): available 12, needed 50"** (one line per short product). The sender does not hold enough. Nothing was shipped. Lower the quantities, or bring in more stock, and ship again.
- **"This document is no longer a draft: someone changed it meanwhile. Reload the page."** Someone else shipped or cancelled the draft. Reload.
- **"This document changed status meanwhile. Reload the page."** Someone else received or closed the transfer. Reload.
- **"Fix the highlighted fields before saving."** Choose both locations and add at least one line with a whole quantity.
- **"This item no longer exists."** Go back to the list.
- **"You are not allowed to do this."** Your role or location does not allow it. Ask the owner.
