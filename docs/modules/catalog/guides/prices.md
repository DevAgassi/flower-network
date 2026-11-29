---
title: Set prices
module: catalog
kind: guide
audience: [owner, admin]
---

# Set prices

The price is what a customer pays for one piece of an item. You set it for each item that is sold: for a product without sizes that is the product itself, for a product with sizes (50 cm, 60 cm, S, M, L) it is each size. Amounts are in the network currency chosen in [the network settings](../../platform/guides/owner-settings.md).

## Before you start

- Check the network currency. As soon as the first price is saved, the currency can no longer be changed.
- Florists see prices but cannot change them. Owners and admins set them.

## Set the price of a new product

1. Open **Products** and press **New product**.
2. Fill in the name, the address name and the SKU.
3. Type the **Price of the master variant**, for example `1250` or `1250.50`. Leave it empty if the price is not known yet.
4. Save.

## Set or change the price of a size

1. Open **Products** and the product.
2. In the **Variants** card the **Price** column shows the current prices; `—` means no price yet.
3. Press **Edit** next to the variant, type the new **Price** and save. To add a size with its price, press **Add variant**.
4. To remove a price, clear the field and save.

The price must be greater than zero. Free items and discounts come later with promotions.

## Good to know

- When a product gets its first size, the product itself is no longer sold, so its own price is removed: give each size its price. In the variants table the main variant then shows "not sold".
- If you delete all sizes later, the product is sold on its own again, but without a price: set it again.
- A bouquet has its own price. It is not calculated from the flowers it is made of.
- An item without a price is kept in the catalog but cannot be sold to customers.
- Orders keep the price they were placed with: changing a price never changes past orders.
