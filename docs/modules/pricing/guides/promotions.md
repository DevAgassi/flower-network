---
title: Manage promotions and coupon codes
module: pricing
kind: guide
audience: [owner, admin]
---

# Manage promotions and coupon codes

Open **Promotions** in the menu. A promotion gives a discount or free delivery to a customer who types one of its coupon codes into the cart. A promotion has a period, an optional usage limit, **Conditions** (when it applies) and **Rewards** (what the customer gets). The codes are added after the promotion is saved.

The list shows **Name**, **Status**, **Period**, **Used** and **Codes**. Narrow it with **Show**: **All promotions**, **Active only** or **Switched off only**.

## Statuses

- **Running**: the promotion applies now.
- **Scheduled**: the start time is still ahead.
- **Expired**: the end time has passed.
- **Used up**: the usage limit is reached.
- **Switched off**: **Active** is off; no code works.

## Create a promotion

1. Press **New promotion**.
2. Enter a **Name** (up to 120 characters; only staff see it) and, if you want, a **Description**.
3. Optionally set **Starts at** and **Expires at**. Leave a field empty for no limit. The start must be before the expiry. The times are in your browser's time zone.
4. Optionally set the **Usage limit**: the most uses over all codes of the promotion. Leave it empty for unlimited.
5. Add **Conditions** with **Add a condition:**. All conditions must be met. You may add each kind once. With no condition, the promotion applies to any cart with a valid code.
6. Add **Rewards** with **Add a reward:**. Add at least one; each kind once. Use **Remove** to drop a condition or reward.
7. Press **Create promotion**.

### Conditions

- **Minimum items total**: the goods in the cart, before discounts, add up to at least the amount. Example: "Items total is at least 50.00".
- **Products**: the cart holds at least one of the chosen products. Search by name or SKU, press **Add**. Up to 100 products.
- **Categories**: the cart holds a product from one of the chosen categories or their subcategories.
- **Stores**: the order is placed for one of the chosen stores.

### Rewards

- **Order discount**: takes **Percent** (1-100) or an **Amount** off the whole order. Example: 10 percent off the order, or 5.00 off.
- **Discount on matching items**: takes **Percent** or an **Amount off each unit**. It applies only to the items that match the **Products** or **Categories** condition, or to every item when there is none. Example: 20 percent off roses.
- **Free delivery**: the delivery cost is not charged. On a pickup order there is no delivery cost, so nothing is used up.

## Change a promotion

Open it from the list, edit and save. The page says "Saved." It shows how many times it was used. Conditions and rewards are replaced as a whole.

## Switch a promotion off

Promotions are never deleted. To stop one, open it, turn **Active** off and save. No code of it works until you turn it on again. Its history stays.

## Coupon codes

Open a promotion to see **Coupon codes** with **Code**, **Used**, **Created** and **Actions**. Used is shown as "used / limit", for example "3 / 10", or "3 / ∞" when unlimited.

### One memorable code

Under **Add one code** enter the **Code**: 3-32 characters, A-Z, 0-9, "_" and "-". Case does not matter. Optionally set **Uses per code**; empty is unlimited. Press **Add code**. A code that already exists, in any promotion, is refused.

### A batch of random codes

1. Under **Generate a batch** enter **How many** (1 to 1000).
2. Optionally enter a **Prefix**: up to 10 characters, A-Z and 0-9. Ten random characters follow it.
3. Optionally set **Uses per code**, for example 1 for single-use codes.
4. Press **Generate**.

A window lists the new codes. Press **Copy all** or **Download CSV** now; the codes are also in the list later.

### Delete a code

Press the delete button of a row and confirm. The code stops working. A code that was ever used cannot be deleted: switch the promotion off instead.

## What the customer sees

The customer types the code into the cart and sees the discount at once. One code per order; promotions do not add up. If the code does not apply (switched off, expired, used up, conditions not met), the cart refuses it with a reason. The discount is shown as "Promo code" with the code on the cart, checkout and order page.

## Messages you may see

- **"The start must be before the expiry."** Fix the period.
- **"Add at least one reward."** Add a reward before saving.
- **"Each kind of condition or reward can be added only once."** Remove the duplicate.
- **"Could not copy. Select the codes and copy them by hand."** Use **Download CSV** instead.
