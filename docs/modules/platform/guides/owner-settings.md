---
title: Set the network settings
module: platform
kind: guide
audience: [owner]
---

# Set the network settings

The network settings are the currency, the country, the time zone and the default language of your whole network. Only the owner can change them. You confirm them once during the [first setup](owner-first-setup.md); later you find them here.

## Change the settings

1. Open **Settings** in the menu.
2. Choose the **currency** your network sells in.
3. Choose the **country**.
4. Choose the **time zone**. Opening hours of your locations and all dates follow it.
5. Choose the **default language**, or leave it empty to use the language of the installation. Staff and customers who picked their own language keep it.
6. Choose **Cash rounding**: the smallest coin that cash at the counter is rounded to, or **Off**. In Ukraine choose 0.50 (the rule since 1 October 2025). Card payments are never rounded.
7. Set **Discount limit at the counter, %**: the largest share of a ticket staff may take off without a manager. With 0 every discount needs a manager. You and administrators give any discount.
8. Press **Save**.

A new cash rounding applies from the next cash shift of each store. A shift that is already open keeps its rule until it closes.

The new time zone and language show everywhere within about a minute.

## Why the currency locks

Amounts are stored as whole minor units (for example cents) without a currency next to each one. Changing the currency later would turn every old amount into a different sum. So as soon as the first goods receipt or stock batch exists, the currency field is disabled and the screen explains why. The country, time zone and language can still change at any time.

If you picked the wrong currency before any goods came in, change it now. After the lock, it cannot be changed.

## Check that messages work

The **Test email** block on the same page sends a test message to your own address, **Test SMS or Viber message** sends one to a phone. See [Check that messages reach customers](../../notifications/guides/owner.md).
