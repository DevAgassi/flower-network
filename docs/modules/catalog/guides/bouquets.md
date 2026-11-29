---
title: Set up bouquets
module: catalog
kind: guide
audience: [owner, admin]
---

# Set up bouquets

A bouquet is sold as one item but made of other items: for example 15 roses, 5 eucalyptus stems and one wrap. Here you tell the system what a bouquet consists of and how it is made. Later, assembly and stock use this recipe to know what to take from the shelf.

## Before you start

- Create the bouquet as a product ([Manage products](products.md)). If it comes in sizes (S, M, L), add a variant for each size: every size has its own recipe.
- Create every component as a product too: flowers, greenery, wraps, ribbons. Components may stay in **draft**; customers never see them.

## Set the composition

1. Open **Products** and the bouquet.
2. Find the **Composition** card below the variants.
3. If the product has several sizes, choose the **Variant** whose recipe you are setting.
4. Choose the **Kind**:
   - **Bouquet assembled in advance:** florists assemble it ahead of time and it is kept in stock like any item.
   - **Bouquet made to order:** it is assembled for each order. It has no stock of its own; how many can be sold is worked out from its components.
5. Under **Add a component**, type part of a name or SKU and press **Add** next to the item you need.
6. Set **Pieces** for every component. Use **Remove** to take a component out.
7. Save. You see "Composition saved."

To turn a bouquet back into an ordinary item, choose **Ordinary item** and save: the components are cleared.

The variants table marks bouquets with **Bouquet** (assembled in advance) or **To order**.

## Rules to know

- A bouquet is made of ordinary items only: a bouquet cannot be a component of another bouquet, and an item used in a bouquet cannot become a bouquet itself.
- A bouquet needs at least one component and has at most 50. Pieces are whole numbers from 1 to 1000.
- An item used in a bouquet cannot be deleted until it is removed from that bouquet's composition.
- A product whose single (master) variant is a bouquet or a component cannot get more variants. Clear the composition first.
- A bouquet made to order cannot be received from a supplier: it has no stock of its own.

## Messages you may see

- **"This item is a component of a bouquet. Remove it from the bouquet's composition first."** Open the bouquet, remove the component, save, then delete the item.
- **"This variant is a component of another bouquet, so it cannot be a bouquet itself."** Take it out of the other bouquet first, or create a separate product for the bouquet.
- **"This SKU or combination of options is already used by another variant of the product, or the master variant is part of a bouquet recipe."** Choose another SKU or other values; if the product is a bouquet or a component, clear its composition before adding sizes.
- **"Check the form: some values are not accepted."** A component may have been deleted, or the kind and the list do not match (an ordinary item with components, a bouquet without them). Fix and save again.
- **"You are not allowed to do this."** Only the owner and admins set compositions.
