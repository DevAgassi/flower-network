---
title: Manage products
module: catalog
kind: guide
audience: [owner, admin]
---

# Manage products

Open **Products** in the menu. The list shows each product with its name, SKU, status and number of variants.

## Find a product

- Type in **Search by name or SKU**.
- Choose a **Status** (draft or active) or a **Category** to narrow the list.
- Press **Clear filters** to see everything again.
- Press **Show more** at the bottom to load more products.

## Add a product

1. Press **Add product**.
2. Enter the name. The slug is filled in for you; change it if you want another web address. Use lowercase letters, digits and single hyphens.
3. Optionally write a description.
4. Enter the **SKU of the master variant** (letters, digits and `. _ -`; it is stored in capitals).
5. Choose the status. A **draft** is being prepared and is not shown to customers.
6. Press **Create**.

## Change a product

1. Open the product from the list.
2. Change the name, slug, description or status.
3. Press **Save changes**.

To see the product as customers do, press **Open on the site** beside its name: the page opens in a new tab, in the language of the admin. When customers cannot see the product, the reason is there instead of the button: it is a draft, or none of the variants you sell has a price.

## Variants

A variant is the concrete form you sell, with its own SKU, for example "Ecuador rose, 60 cm". Every product has a **Master** variant. While the master is the only variant, it is the one sold. Once you add other variants, only those are sold and the master stays as a placeholder. The master cannot be deleted.

1. On the product page find **Variants** and press **Add variant**.
2. Enter the SKU and a position. Variants are listed by position, lowest first (0-10000).
3. If the product has option types, choose one value for each (see [Manage options](options.md)).
4. Save. Use the edit and delete buttons in the row to change or remove a variant.

If the product has options, the **Options** column of the variants table shows each variant's values, for example "60 cm".

## Put a product into categories

1. On the product page find **Categories**.
2. Tick every category the product belongs to, in any category tree.
3. Press save. The new choice replaces the previous one.

If there are no categories yet, create them first: [Manage categories](categories.md).

## Delete a product

Press **Delete product** and confirm. The product and its variants leave the catalog. Orders and stock history keep pointing at it, and its slug and SKUs become free.

## Messages you may see

- **"This slug or SKU is already used."** Choose another slug or SKU.
- **"This SKU is already used."** Choose another SKU.
- **"This slug is already used."** Choose another slug.
- **"This SKU or combination of options is already used by another variant of the product."** Change the SKU or pick other option values.
- **"This item no longer exists."** Someone else deleted it. Go back to the list.
- **"Check the form: some values are not accepted."** Fix the marked fields.
- **"You are not allowed to do this."** Your role does not allow it. Ask the owner.
