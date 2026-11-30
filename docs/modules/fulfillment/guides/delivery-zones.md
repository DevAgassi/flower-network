---
title: Set up delivery zones
module: fulfillment
kind: guide
audience: [owner, admin]
---

# Set up delivery zones

Delivery zones tell the shop where a store delivers and what it costs. Each zone is a circle around the store. Open **Locations**, then open a store: the **Delivery zones** form is on its page. Warehouses have no zones.

## How a zone works

- A zone has a **radius** in kilometers, a **cost** and a **minimum order**.
- An address belongs to the **smallest zone** that covers it. Distance is a straight line from the store, not by road.
- The **minimum order** is the goods total the customer needs for that zone, after discounts and without delivery. Leave it empty for no minimum.
- Cost and minimum are in the network currency. Enter them like `80` or `80,50`.
- Pickup is always free and always available.

## Add or change zones

1. Open **Locations** and open the store.
2. In **Delivery zones**, press **Add zone**.
3. Enter the **radius, km** (up to 3 decimals, comma or dot), the **cost** and the **minimum order**.
4. Repeat for every zone. Farther zones usually cost more.
5. Press **Save**. Saving replaces the whole set of zones.

To remove a zone, press **Remove** next to it, then **Save**.

## A store that does not deliver

Remove all zones and save. The store then offers pickup only; customers cannot choose a courier.

## Placed orders

Orders keep the delivery cost they were placed with. Changing zones affects new orders only.

## Messages you may see

- **"Radius must be between 0.001 and 100 km."** Correct the radius.
- **"Another zone already has this radius."** Each zone needs its own radius.
- **"Enter a cost like 80 or 80,50."** Fix the cost.
- **"Enter a minimum like 500 or leave it empty."** Fix or clear the minimum.
- **"The cost is too large."** and **"The minimum is too large."** Enter a smaller amount.
- **"You are not allowed to do this."** Your role does not allow it. Ask the owner.
