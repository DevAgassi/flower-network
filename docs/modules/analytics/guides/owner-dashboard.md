---
title: Owner dashboard
module: analytics
kind: guide
audience: [owner, admin]
---

# Owner dashboard

Open **Dashboard** in the menu, right after Home. It shows sales, margin and waste of a period, in the network currency. Only an owner or an administrator has access; florists and couriers do not see it.

## Choose a period and a store

1. Under **From** and **To**, type the first and the last day. Both days are included. The default is the last 30 days.
2. Or press a preset: **Today**, **Last 7 days**, **Last 30 days**, **This month**. The days follow the time zone of the network.
3. Under **Store**, choose one store or **All stores**. Archived stores stay in the list and are marked **archived**, so you can see their past sales.
4. The period is at most 366 days. The choices stay in the address of the page, so you can share the link.

## What the figures mean

- **Net revenue:** goods sold minus the value of returns received in the period. Shipping is not included.
- **Cost of sales:** what the sold goods cost you, minus the cost of the returned goods.
- **Margin:** net revenue minus cost of sales, and its share of net revenue. It is before shipping and before waste: waste is shown on its own and is not taken off the margin.
- **Orders:** counter and online orders whose goods left the store in the period. A sale counts on the day the goods were handed over or dispatched, not on the day of the order.
- **Waste:** the cost and the pieces that left the stock without a sale, for example wilted flowers, a count shortage or a transfer loss.

## Charts and tables

Below the cards are charts, and below the charts are tables with the same figures. The chart of the stores draws the eight with the highest net revenue; the table has all of them. The table by day starts with the ten latest days; press **Show more** for earlier ones. Both follow the chosen period and store.

- **By day:** lines of net revenue, margin and waste cost. A margin below zero means the goods were sold for less than they cost.
- **By store:** net revenue and margin of each store, the best-selling store first.
- **By channel:** the share of the counter and of online orders.
- **Top variants by sales** and **Top variants by waste:** the ten products with the largest amounts.
- **Waste by reason:** what the waste of each reason cost. The table also shows the average age of the pieces in hours.

Point at a line, a bar or a slice to see the exact amounts. A day without sales is shown with zeros.

## Custom bouquets

In **Top variants by sales** the row **Custom bouquets** is every custom bouquet, assembled from components: it has no product of its own. Line totals in this table are before discounts that apply to the whole order, so they can be a little higher than the real revenue. The revenue in the cards and tables by day is exact.

## How fresh the data is

The note at the top of the page says: "Sales are live. Returns and waste as of …".

- Sales appear within seconds of the sale.
- Returns, waste and the top lists are updated every 10 minutes, so they can be up to 10 minutes late. Press **Refresh** to load the page again.

When the note says "not refreshed yet", the returns and waste have not been calculated since the system was set up. Wait up to 10 minutes and press **Refresh**. If it stays so, tell the person who runs the system: the background job that refreshes the figures is not running.

## When something looks wrong

- **Nothing in this period:** no sales, returns or waste for the chosen days and store. Widen the period or choose **All stores**.
- **A store is missing from the tables:** a store appears when it has any figure in the period.
- **A return or write-off is not there yet:** wait for the next refresh, see above.
