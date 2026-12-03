---
title: Delivery time slots
module: fulfillment
kind: reference
audience: [developer]
---

# Delivery time slots

When a store delivers and how many courier orders each window takes. Overview: [Fulfillment module](README.md).

## Schedule and slots

Two tables in [`fulfillment.schema.ts`](../../../apps/api/src/fulfillment/fulfillment.schema.ts).

`delivery_schedule` is the **weekly pattern** of a store, in the network time zone:

| Column                     | Meaning                                         |
| -------------------------- | ----------------------------------------------- |
| `location_id`              | the store (FK)                                  |
| `weekday`                  | ISO weekday, 1 = Monday .. 7 = Sunday           |
| `starts_at`, `ends_at`     | wall-clock `time`, `starts_at < ends_at`        |
| `capacity`                 | courier orders one date's window takes, 1..1000 |
| `created_at`, `updated_at` | `timestamptz`                                   |

Unique `(location_id, weekday, starts_at)`; CHECKs on the ranges.

`delivery_slots` is a **concrete window on a date**, created lazily:

| Column                     | Meaning                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| `location_id`              | the store (FK)                                                      |
| `starts_at`, `ends_at`     | `timestamptz`, `starts_at < ends_at`                                |
| `capacity`                 | override, 0..1000: `null` takes the schedule's, `0` closes the slot |
| `booked`                   | non-cancelled courier shipments holding the slot, ≥ 0, default 0    |
| `created_at`, `updated_at` | `timestamptz`                                                       |

Unique `(location_id, starts_at)`. Rows are never deleted.

- Listing **never writes**. A row appears when the window is first booked or when staff override its capacity; every other slot is computed from the schedule.
- The row keeps the `ends_at` it was created with. If staff later change the schedule, an existing row (and the shipments that copied its window) keeps the old window; new windows are matched by their start instant.
- A store **without a schedule delivers without a time**: courier orders need no slot and listings are empty.
- Warehouses have no schedule (`409`).

## Calculator

Pure functions in [`delivery-slots.ts`](../../../apps/api/src/fulfillment/delivery-slots.ts), tested in [`delivery-slots.spec.ts`](../../../apps/api/src/fulfillment/delivery-slots.spec.ts):

- `SLOT_LEAD_MINUTES = 60`: a slot stops taking orders 60 minutes before it starts. `SLOT_HORIZON_DAYS = 14`: local dates ahead, today included. Both are constants, not settings.
- `computeSlots({ schedule, rows, timeZone, now })`: for each of the next 14 local dates, each window of that weekday that starts at least 60 minutes from `now`, merged with its row: effective `capacity` = override ?? schedule's, `booked`, `overridden`, `available = booked < capacity`.
- `findWindow(schedule, timeZone, slotStart, now, leadMinutes = 60)`: the window whose start on its local date equals `slotStart` exactly, with its `scheduleCapacity`. Otherwise `'unknown'` (not a window start, or beyond the horizon) or `'too_late'` (a past date, or starts inside the lead time).

### Time zone

Windows are wall-clock times in the **network time zone** from [settings](../platform/settings.md). [`common/time-zone.ts`](../../../apps/api/src/common/time-zone.ts) (`zoneOffsetMs`, `localTime`, `localDate`; the seed clock uses it too) turns a local date and time into the right UTC instant, so a 10:00 window stays 10:00 local across a DST switch (the UTC instant moves by an hour). Spec: [`time-zone.spec.ts`](../../../apps/api/src/common/time-zone.spec.ts), including Europe/Kyiv on 2026-03-29 and 2026-10-25.

## `DeliverySlotsService`

[`delivery-slots.service.ts`](../../../apps/api/src/fulfillment/delivery-slots.service.ts):

- `schedule(locationId)`: windows by weekday and start; `404` unknown location.
- `replaceSchedule(locationId, windows)`: replaces the whole set in one transaction under `pg_advisory_xact_lock` (`delivery_schedule:<id>`); `404` unknown, `409` warehouse.
- `hasSchedule(db, locationId)`: whether the store has any window.
- `slots(db, locationId, now?)`: schedule plus rows with `starts_at` in the horizon, through `computeSlots`; empty without a schedule. `upcoming(locationId)` is the staff form (`404` unknown).
- `overrideCapacity(locationId, startsAt, capacity | null)`: see [override](#capacity-override).
- `book(tx, locationId, slotStart, now?)` and `release(tx, slotId)`: see below.

## Booking

`OrdersService.placeFromCart` books **inside the checkout transaction**, after the zone check and before the shipment insert, so a failed order frees the place.

`book` runs `findWindow`, then two statements:

```sql
insert into delivery_slots (location_id, starts_at, ends_at) values (…)
  on conflict (location_id, starts_at) do nothing;
update delivery_slots set booked = booked + 1
  where location_id = $1 and starts_at = $2
    and booked < coalesce(capacity, $scheduleCapacity)
  returning *;
```

No row from the update means the slot is full (`409`). **Why it never overbooks:** the insert makes sure one row exists whoever comes first; the update takes the row lock and re-checks the capacity in its `where`, so concurrent placements queue on the lock and each sees the committed count. There is no read-then-write gap. The e2e test places two orders into a capacity-1 slot at once: one `201`, one `409`.

The shipment copies the row's window (`slot_start`, `slot_end`) and its `delivery_slot_id`, so later schedule changes do not alter a placed order.

### Release

`ShipmentsService.apply`: when a shipment moves to `cancelled` and has a slot, `release` runs in the same transaction: `booked = booked - 1 where booked > 0`. Only `cancelled` frees a place; the slot keeps counting for every other state.

## Capacity override

`overrideCapacity` upserts the row (`on conflict (location_id, starts_at) do update set capacity`):

- `null` resets to the schedule's capacity, `0` closes the slot, any value 1..1000 replaces it.
- The start must be a schedule window start (`404` `No such slot`).
- The **lead time does not apply** to staff, so a slot inside the next hour can still be changed; a slot that has **already started** is refused (`409` `This delivery slot has already started`).
- Existing bookings are kept. Lowering the capacity below `booked` (or to 0) only makes the slot full: nobody is cancelled.

## Endpoints

[`delivery-slots.controller.ts`](../../../apps/api/src/fulfillment/delivery-slots.controller.ts) (staff) and `GET /cart/delivery-slots` in [`cart.controller.ts`](../../../apps/api/src/cart/cart.controller.ts) (public).

| Method | Path                                        | Access                 | What                                                                                                                |
| ------ | ------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/locations/{id}/delivery-schedule`         | any staff session      | `{ locationId, windows }`, sorted; times as `HH:MM`; `404` unknown location                                         |
| `PUT`  | `/locations/{id}/delivery-schedule`         | `locations:manage`     | body `{ windows: [{ weekday, startsAt, endsAt, capacity }] }` replaces the set; returns the same shape              |
| `GET`  | `/locations/{id}/delivery-slots`            | any staff session      | `{ locationId, slots }` for the next 14 days: `startsAt`, `endsAt`, `capacity`, `booked`, `overridden`, `available` |
| `PUT`  | `/locations/{id}/delivery-slots/{startsAt}` | `locations:manage`     | body `{ capacity: 0..1000 \| null }`; `startsAt` is the ISO instant of the window start; returns the slot           |
| `GET`  | `/cart/delivery-slots`                      | public, `X-Cart-Token` | `{ slots: [{ startsAt, endsAt, available }] }` of the cart's store                                                  |

- `PUT` schedule: at most 12 windows per weekday, no overlap within a weekday, `HH:MM` times, start before end (`400`); `404` unknown location; `409` warehouse. An empty list removes the schedule.
- `PUT` slot: `404` unknown location or no such slot; `409` warehouse or a started slot.
- `GET /cart/delivery-slots`: `capacity` and `booked` are **not** exposed publicly. Empty list when the store has no schedule; `404` unknown cart; `409` when the cart has no active store (`Choose an active store first`).

## Order placement

`POST /orders` with `shipment.method = courier` takes an optional `slotStart` (ISO datetime, an instant from `GET /cart/delivery-slots`). After the zone check:

| Case                                                 | Result                                         |
| ---------------------------------------------------- | ---------------------------------------------- |
| store has a schedule, no `slotStart`                 | `409` `Choose a delivery slot`                 |
| store has no schedule, `slotStart` given             | `409` `This store has no delivery slots`       |
| `slotStart` is not a window start, or beyond 14 days | `409` `No such delivery slot`                  |
| slot starts in under 60 minutes, or is past          | `409` `This delivery slot is too soon to book` |
| slot full or closed                                  | `409` `This delivery slot is full`             |

On a `409` nothing is written and the cart is kept. Pickup orders take no slot. The order views (guest and staff) show the shipment's `slotStart` and `slotEnd` (nullable ISO). See [Shipments](shipments.md#table), [Orders](../orders/orders.md).

## Admin

The store page in the admin app has a **Delivery schedule** form and an **Upcoming delivery slots** list ([`delivery-schedule-editor.tsx`](../../../apps/admin/src/components/delivery-schedule-editor.tsx), [`delivery-slots-list.tsx`](../../../apps/admin/src/components/delivery-slots-list.tsx)). Guide: [Set up delivery slots](guides/delivery-slots.md).

## Invariants

`pnpm db:verify` checks `delivery_slots_booked_matches_shipments` (`booked` = non-cancelled shipments holding the slot) and `shipment_slot_matches_slot_row` (the copied window and store equal the slot row's) ([Seed data](../platform/seed-data.md#invariants-pnpm-dbverify)). The seed gives every store a schedule.

Tests: [`delivery-slots.e2e-spec.ts`](../../../apps/api/test/delivery-slots.e2e-spec.ts).
