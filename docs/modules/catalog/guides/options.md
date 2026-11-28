---
title: Manage options
module: catalog
kind: guide
audience: [owner, admin]
---

# Manage options

Open **Options** in the menu. An **option type** is a way a product varies, for example "Length" or "Size". Its **values** are the choices, for example 50 cm, 60 cm, 70 cm. Option types are shared: define "Length" once and use it for every rose.

## Add an option type

1. Press **Add option type**.
2. Enter the name. The slug is filled in for you; change it if needed (lowercase letters, digits, single hyphens).
3. Optionally set the **Position**: types are listed by position, lowest first.
4. Save.

Use the edit button in the row to rename a type or change its position.

## Add values

1. Find the option type in the list and press **Add value**.
2. Enter the name, the slug and, if needed, the position.
3. Save.

Edit a value to rename it or change its position.

## Give a product its option types

1. Open the product and find **Options this product varies by**.
2. Tick the option types that tell its variants apart. The order is the order of the selects in the variant form.
3. Press **Save changes**.

You can add option types only while the product has no variants besides the master. If it has some, delete those variants first, then add the option type, then add the variants again. Removing an option type is always possible unless two variants would then be identical.

If there are no option types yet, create them first, as described above.

## Add variants with values

1. On the product page press **Add variant**.
2. Enter the SKU and a position.
3. For each option type of the product, choose a value. Every option type needs exactly one value.
4. Save.

Two variants of one product cannot have the same values. The **Options** column of the variants table shows each variant's values. The master variant never has values.

## Delete

- **A value** can be deleted only when no variant uses it.
- **An option type** is deleted together with its values, and only when no product uses it.

Deleting cannot be undone.

## Messages you may see

- **"This option is still in use, so it cannot be deleted. Remove it from the products or variants that use it first."** Delete the variants that use the value, or take the option type off the products, then try again.
- **"The options cannot be changed: a product with variants cannot get a new option type, and removing one must not make two variants identical. Delete the variants first."** Delete the variants and try again.
- **"This SKU or combination of options is already used by another variant of the product."** Choose another SKU or other values.
- **"This slug is already used."** Choose another slug.
- **"This item no longer exists."** Someone else deleted it. Reload the page.
- **"Check the form: some values are not accepted."** Fix the marked fields. For a variant, choose a value for every option type.
- **"You are not allowed to do this."** Your role does not allow it. Ask the owner.
