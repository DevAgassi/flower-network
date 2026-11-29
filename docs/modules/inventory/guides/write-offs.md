---
title: Write off goods
module: inventory
kind: guide
audience: [florist, admin, owner]
---

# Write off goods

Open **Write-offs** in the menu. A write-off takes pieces that cannot be sold (wilted, broken, lost) off the stock of one location and records why. It starts as a **Draft**; the stock changes only when you **post** it. The list shows **Number**, **Status**, **Location**, **Lines**, **Created**, **Posted** and, for the owner and admin, **Total cost**. Narrow it with **Status** or **Location**; press **Clear filters** to see everything.

## Create a draft

1. Press **New write-off**. The button is shown only to staff who may write off goods.
2. Choose the **Location**: one of your locations.
3. Optionally enter a **Note**. It is required when any line has the reason **Other**.
4. Press **Add product**, search by product name and pick a variant. The same product can be added again, for example 5 wilted and 2 damaged roses on two lines.
5. Enter the **Quantity**: a whole number of pieces. Use the bin button of a row to drop a line.
6. Choose the **Reason** of the line:
   - **Wilted**: the flowers faded or dried out.
   - **Damaged**: broken, crushed or frozen during work.
   - **Supplier defect**: delivered in bad condition.
   - **Lost**: the pieces cannot be found.
   - **Internal use**: used for the shop's own needs, for example decoration.
   - **Other**: anything else. Explain it in the **Note**.
7. Choose the **Batch**. **Oldest first (FIFO)** is the default and fits most cases. Pick a specific batch, shown as "received 12 Nov · 40 left", when the spoiled pieces come from that delivery. The owner and admin also see its unit cost. If you change the location, the chosen batches are cleared.
8. Press **Save draft**.

The same product with the same batch and reason cannot be on two lines.

## Change, post and cancel

1. To change a draft, open it, edit and press **Save changes**. The page says "Saved."
2. Save any changes, then press **Post** and confirm. The pieces leave the stock at once, from the chosen batches or oldest first. A posted write-off cannot be undone.
3. To drop a draft, press **Cancel write-off** and confirm. No stock changes and this cannot be undone.

## Finished write-offs

Posted and cancelled write-offs open read-only: the lines with reason and quantity, the chosen batch, who posted or cancelled and when. The owner and admin also see **Cost** per line, the batches the pieces were taken from and the **Total cost**, which is the loss. Florists do not see costs. If you may not write off goods, every write-off opens read-only. A posted write-off appears in the [stock](stock.md) movements as **Write-off**, and its source opens this page.

## Messages you may see

- **"Red rose 60 cm (ROSE-60): available 12, needed 50"** (one line per short product). The location does not hold enough. Nothing was written off. Lower the quantities and post again.
- **"Red rose 60 cm (ROSE-60), batch of 12 Nov: 3 left, 5 to write off"**. The chosen batch holds fewer pieces than the line, because some were sold or written off since you saved. Lower the quantity or choose another batch, save and post again.
- **"Write a note: a line has the reason "Other"."** Fill in the **Note**.
- **"The write-off was rejected. Check that the location is active, every product can hold stock and the chosen batches belong to the location."** Fix the lines and try again.
- **"This document is no longer a draft: someone changed it meanwhile. Reload the page."** or **"This document changed status meanwhile. Reload the page."** Someone else posted or cancelled it. Reload.
- **"Fix the highlighted fields before saving."** Choose a location and add at least one line with a whole quantity.
- **"You are not allowed to do this."** Your role or location does not allow it. Ask the owner.
