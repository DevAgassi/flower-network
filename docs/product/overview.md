---
title: Product overview
module: product
kind: overview
audience: [owner, admin, developer]
---

# Product overview

Flower Network is an omnichannel e-commerce platform for a city network of flower shops. It is built to grow from a local network to a large system (the scale of a big marketplace or a pharmacy chain) without rewriting the code base.

## Domain

One owner's network of flower shops inside a city: 5 to 9 retail locations and 1 or 2 central warehouses.

## How it works: omnichannel and BOPIS

BOPIS means buy online, pick up in store.

- A customer sees on the website which shops have the product in stock, like a pharmacy directory.
- The customer chooses pickup from a given shop or courier delivery.
- Offline sales (the florist's POS screen at the shop counter) and online orders are synchronised in real time.
- Goods move between shops and the central warehouse (stock transfers).
- Write-offs are tracked, which is a specific need of flowers: they spoil.
- Bouquets are kits: they are assembled from single flowers, which are written off the stock.

## Looking ahead

The database and the modules are designed so that the system can later grow into a multi-vendor marketplace by adding a `merchants` entity.

## Where to go next

- How the system is built: [Architecture](../architecture.md) and [decisions](../decisions/README.md).
- Features, stages and status: [ROADMAP.md](../../ROADMAP.md).
- How each module works: the module folders under [docs/](../README.md).
