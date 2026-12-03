---
title: Manage locations
module: locations
kind: guide
audience: [owner, admin]
---

# Manage locations

Open **Locations** in the menu. A location is a **store** (sells at the counter) or a **warehouse** (receives goods and sends transfers). The list shows name, kind, status, address and phone.

## Add a location

1. Press **Add location**.
2. Enter the name and choose the kind: store or warehouse.
3. Enter the address and, optionally, the phone (digits, spaces, `()`, `-` and a leading `+`).
4. Enter the **latitude** and **longitude**. A store needs both. For a warehouse fill in both or leave both empty. Example: 50.4501.
5. For a store, set **Pickup hold, hours**: how long a ready pickup order waits for the customer before it expires (1 to 168, default 24).
6. Set the opening hours (below).
7. Press **Create**.

## Opening hours

Times are in the Kyiv time zone. For each day of the week choose:

- **Closed**: no hours that day.
- **Open**: enter **Opens** and **Closes**. Opening must be earlier than closing.
- **24 hours**: open all day.

Closing at 00:00 means midnight, so 10:00 to 00:00 is open until the end of the day.

## Change a location

1. Open the location from the list.
2. Change any field.
3. Press **Save changes**.

## Archive and restore

Press **Archive** and confirm when a location is closed for good. It disappears from lists and pickers (for example when you choose where a staff member works) but stays in history.

To see archived locations, tick **Show archived** on the list. Open one and press **Restore** to bring it back.

## Messages you may see

- **"A location with this name already exists."** Choose another name.
- **"A store needs latitude and longitude."** Fill in both coordinates.
- **"Fill in both latitude and longitude, or leave both empty."** Complete or clear the pair.
- **"Latitude must be between -90 and 90."** and **"Longitude must be between -180 and 180."** Correct the number.
- **"Opening must be earlier than closing."** Fix the times of that day.
- **"This item no longer exists."** Reload the list.
- **"You are not allowed to do this."** Your role does not allow it. Ask the owner.
