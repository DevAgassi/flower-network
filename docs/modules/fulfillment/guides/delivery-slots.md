---
title: Set up delivery slots
module: fulfillment
kind: guide
audience: [owner, admin]
---

# Set up delivery slots

Delivery slots are the time windows in which a store delivers, for example 10:00–12:00. The customer picks one at checkout. Open **Locations**, then open a store: the **Delivery schedule** and **Upcoming delivery slots** are on its page. Warehouses have no slots.

## How slots work

- The **schedule** is a weekly pattern: for each weekday, one or more windows with a **capacity**, the number of courier orders the window takes.
- Times are in the network time zone.
- Customers see the next 14 days. A slot closes for orders **60 minutes before it starts**.
- A full slot cannot be chosen. Pickup orders do not use slots.
- A store with **no windows** delivers without a time: the customer does not choose one.

## Set the weekly schedule

1. Open **Locations** and open the store.
2. In **Delivery schedule**, press **Add window** under a weekday.
3. Enter **From**, **To** (like `10:00`) and the **Capacity**.
4. Repeat for every window and weekday. Windows of one day must not overlap.
5. Press **Save**. Saving replaces the whole schedule.

To remove a window, press **Remove**, then **Save**. To stop giving delivery times, remove all windows and save.

## Close or enlarge a slot on a peak day

Use **Upcoming delivery slots**: it lists the next 14 days, with `booked / capacity` for each slot.

1. Find the date and the window.
2. Enter a new capacity and press **Set**. Enter `0` to close the slot.
3. To go back to the schedule's capacity, press **Reset**.

A slot marked **capacity changed** has its own capacity. Existing orders are kept: if you set a capacity below the number already booked, nobody is cancelled, the slot just takes no more. You can change a slot that starts in less than an hour, but not one that has already started.

## Placed orders

Orders keep the slot they were placed with. Changing the schedule affects new orders only. Cancelling an order gives its place back to the slot.

## Messages you may see

- **"Enter times like 10:00."** Fix the time.
- **"A window must start before it ends."** Swap or correct the times.
- **"Windows of one day must not overlap."** Change one of the windows.
- **"Capacity must be a number from 1 to 1000."** Fix the capacity (for one date, `0` is allowed to close it).
- **"You are not allowed to do this."** Your role does not allow it. Ask the owner.
