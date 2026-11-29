---
title: See the stock
module: inventory
kind: guide
audience: [owner, admin, florist]
---

# See the stock

Open **Stock** in the menu. The page shows what one location holds.

## Choose a location

1. Pick a location in **Location**. Owner and admin see every location; a florist sees only their own.
2. If the list is empty, the page says "There are no locations you can see stock for." Ask the owner.

## Three views

Use the tabs to switch.

- **Balances:** each variant with its **Physical**, **Reserved** and **Available** pieces and when it was **Updated**. Available is physical minus reserved.
- **Batches:** the open deliveries of the location: **Received** date, **Pieces received**, **Remaining**, **Source**. Older batches are sold first.
- **Movements:** the history of changes: **Date**, **Type** (for example "Goods receipt" or "Write-off"), **Change**, **Balance after**, **Source** and **Reason**.

The **Unit cost** column of batches is shown only to the owner and admin. A florist does not see purchase prices.

## Look at one variant

1. On **Balances**, press **Batches** or **Movements** in the row.
2. The page shows "Filtered by variant" with the SKU.
3. Press **Show all variants** to remove the filter.

Changing the location clears the variant filter.

## Follow a document

In **Batches** and **Movements**, the source ("Goods receipt", "Stock transfer", "Stock count") is a link to the document for those who may open it; others see plain text. Receipts open for the owner and admin; transfers and counts open for everyone who sees the stock. See [Receive goods](../../procurement/guides/goods-receipts.md), [Move goods between locations](transfers.md) and [Count the stock](counts.md).

## Messages you may see

- **"There is no stock at this location yet."**, **"There are no open batches."**, **"There are no movements."** Nothing to show yet.
- **"Could not load the stock."** Press **Try again**; if it keeps failing, the API may be down.
