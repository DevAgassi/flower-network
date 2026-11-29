---
title: Receive goods
module: procurement
kind: guide
audience: [owner, admin]
---

# Receive goods

Open **Goods receipts** in the menu. A receipt records a delivery from a supplier. It starts as a **Draft**; the stock changes only when you **post** it. The list shows **Number**, **Date**, **Supplier**, **Location**, **Lines**, **Total cost** and **Status**. Narrow it with **Status**, **Location** or a supplier; press **Clear filters** to see everything.

## Create a draft

1. Press **New receipt**.
2. Press **Choose a supplier**, search by name or tax id and pick one. Only active suppliers are offered.
3. Choose the **Location** that receives the goods.
4. Optionally enter the **Supplier's document number** and a **Note**.
5. Leave **Received at** empty to use the time of posting, or enter the date and time of delivery. It cannot be in the future.
6. Add the lines (below).
7. Press **Save draft**.

## Add lines

1. Press **Add product**, search by product name and pick a variant.
2. Enter the **Quantity**: a whole number of pieces.
3. Enter the **Unit cost** as you pay it, with a comma or a dot: `12,50` or `12`.
4. The **Line total** and the **Total** are calculated for you.
5. Use the delete (bin) button of a row to drop a line.

A receipt needs at least one line. If a field is wrong, the form says "Fix the highlighted fields before saving."

## Change a draft

1. Open the receipt from the list.
2. Change the fields or lines.
3. Press **Save changes**. The page confirms with "Saved."

## Post

1. Save any changes first. While the form has unsaved changes, the page says "Save the changes before posting."
2. Press **Post** and confirm. The button is shown only on drafts.

Posting adds the pieces to the stock of the location and cannot be undone. Mistakes in a posted receipt are fixed with a write-off or a stock count.

## Cancel a draft

Press **Cancel receipt** and confirm. The draft is dropped, no stock is added, and this cannot be undone.

## Posted and cancelled receipts

They open read-only, with the dates they were created, posted or cancelled. A posted receipt appears in the [stock](../../inventory/guides/stock.md) of its location.

## Messages you may see

- **"The receipt was rejected. Check that the supplier and the location are active, every product can hold stock and the date is not in the future."** Open the draft and check each point: restore the supplier or pick another, choose an active location, replace a product that cannot hold stock, and fix **Received at**.
- **"This document is no longer a draft: someone changed it meanwhile. Reload the page."** Someone else changed it. Reload.
- **"This item no longer exists."** Go back to the list.
- **"You are not allowed to do this."** Your role does not allow it. Ask the owner.
