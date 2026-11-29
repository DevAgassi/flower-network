---
title: Assemble bouquets
module: inventory
kind: guide
audience: [florist, admin, owner]
---

# Assemble bouquets

Open **Bouquet assembly** in the menu. An assembly turns flowers into ready bouquets of a kit that is **assembled in advance**: the components leave the stock and the bouquets join it. It starts as a **Draft**; the stock changes only when you **post** it. The list shows **Number**, **Status**, **Location**, **Lines**, **Created**, **Posted** and, for the owner and admin, **Total cost**. Narrow it with **Status** or **Location**; press **Clear filters** to see everything.

## Create a draft

1. Press **New assembly**. The button is shown only to staff who may assemble bouquets.
2. Choose the **Location**: one of your locations.
3. Optionally enter a **Note**.
4. Press **Add kit**, search by name and pick a kit. Only kits assembled in advance are offered; a kit made for each order and ordinary flowers are not. Each kit can be added once.
5. Enter the number of **Bouquets**: a whole number from 1 to 1000. Use the bin button of a row to drop a line.
6. Press **Save draft**.

## Check the components

Open the saved draft. **Components needed** lists, for each kit, its components times the number of bouquets, and the **Total per component**. It is calculated from the current recipe of the saved draft. After you change the lines the page says "Save the draft to update this list." If the recipe of a kit changes before you post, the list changes too.

## Post and cancel

1. To change a draft, edit it and press **Save changes**. The page says "Saved."
2. Save any changes, then press **Post** and confirm. The components are taken off the stock at once, oldest first, and the bouquets are added to the stock. A posted assembly cannot be undone.
3. To drop a draft, press **Cancel assembly** and confirm. No stock changes and this cannot be undone.

## Finished assemblies

Posted and cancelled assemblies open read-only. For every kit you see the bouquets, a link to the produced bouquets in stock, and every component with the quantity per bouquet and the quantity consumed. The owner and admin also see **Cost per bouquet**, **Cost**, the batches the components were taken from and the **Total cost**: a bouquet costs what its flowers cost. Florists do not see costs. If you may not assemble bouquets, every assembly opens read-only. The movements appear in the [stock](stock.md) as **Assembly: used** and **Assembly: produced**, and their source opens this page.

## Messages you may see

- **"White chrysanthemum (CHR-W): available 8, needed 12"** (one line per short component). The location does not hold enough of that flower. Nothing was assembled. Lower the number of bouquets, or bring in more stock, and post again.
- **"The assembly was rejected. Check that the location is active and every kit is a stocked kit with a recipe."** Remove the kit that is not assembled in advance, or give it a recipe, then try again.
- **"This document is no longer a draft: someone changed it meanwhile. Reload the page."** or **"This document changed status meanwhile. Reload the page."** Someone else posted or cancelled it. Reload.
- **"Fix the highlighted fields before saving."** Choose a location and add at least one kit with a whole number of bouquets.
- **"You are not allowed to do this."** Your role or location does not allow it. Ask the owner.
