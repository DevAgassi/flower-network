---
title: Count the stock
module: inventory
kind: guide
audience: [florist, admin, owner]
---

# Count the stock

Open **Stock counts** in the menu. A count brings the system's stock of one location back in line with the shelf. It starts as a **Draft**; the stock changes only when you **post** it. The list shows **Number**, **Status**, **Location**, **Lines**, **Counted**, **Posted** and, for the owner and admin, **Shortage** and **Surplus**. Narrow it with **Status** or **Location**; press **Clear filters** to see everything.

## Create a count

1. Press **New count**. The button is shown only to staff who may count.
2. Choose the **Location**: one of yours.
3. Optionally enter a **Note**.
4. Add the lines: press **Add product**, search and pick a variant, or press **Add all stock** (below).
5. For each line enter **Counted**: the whole number of pieces you found on the shelf. Zero is a valid count. Optionally enter a **Reason**.
6. Press **Save draft**.

## Add all stock

Press **Add all stock** (choose the location first). It adds a line for every product the location holds. **Counted** stays empty on purpose: the system does not fill in its own numbers, so you really count. Fill in every line, or remove the lines you did not count. Products already in the list are not added twice.

## See the differences

After you save, each line shows **Expected** (what the system held when you saved) and **Difference** (counted minus expected: negative is a shortage, positive is found pieces). New lines show a dash until you save. The page tells you when the expected quantities were taken: post soon after counting, so sales in between do not distort the result.

To change a draft, edit and press **Save changes**; the expected quantities are read again.

## Post

1. Save any changes first. The page says "Save the changes before posting."
2. Press **Post**. The confirmation says how many lines differ, for example "2 lines differ: 3 pcs short, 1 pcs found."
3. Confirm. The stock follows the differences and this cannot be undone.

The owner and admin also see the **Shortage cost** and **Surplus cost**.

## Cancel a draft

Press **Cancel count** and confirm. No stock changes and this cannot be undone.

## Posted and cancelled counts

They open read-only: **Expected**, **Counted**, **Difference** and **Reason** per line. A posted count appears in the [stock](stock.md) movements of the location as a "Count adjustment".

## Messages you may see

- **"The count was rejected. Check that the location is active and every product can hold stock."** Choose an active location and replace a product that cannot hold stock.
- **Lines such as "Red rose 60 cm (ROSE-60): available 12, needed 15" when posting.** Pieces were sold or moved after you saved, so the shortage is now bigger than the stock. Nothing was posted. Recount, save again to read the new expected quantities, and post.
- **"This document is no longer a draft: someone changed it meanwhile. Reload the page."** Someone else posted or cancelled it. Reload.
- **"Fix the highlighted fields before saving."** Choose the location and enter a whole number in **Counted** on every line.
- **"Only the first N lines fit in one count."** Post this count, then start another for the rest.
- **"This item no longer exists."** Go back to the list.
- **"You are not allowed to do this."** Your role or location does not allow it. Ask the owner.
