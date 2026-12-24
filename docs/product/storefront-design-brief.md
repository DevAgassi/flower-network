---
title: Storefront design brief
module: product
kind: overview
audience: [owner, developer]
---

# Storefront design brief

The input for designing the storefront: what it should feel like, which screens and blocks exist, and which of them the API cannot fill yet. The direction is chosen: the result is the [storefront design](../modules/storefront/design.md), and where the two differ, the design is right.

## Direction

A dense marketplace in the manner of Rozetka, sold with flower photography. The structure is a marketplace: a catalog menu, search in the header, many filters, rows of products by category and group. The mood comes from the photos, so the interface around them stays quiet: milky and light blue surfaces, one quiet colour for the buy button, one reserved for discounts.

Three things differ from an electronics marketplace:

1. **The photo sells.** Product photos are large and portrait (4:5), with little text over them. Specifications come second.
2. **Time matters.** Flowers are bought for a date, often for today, and they spoil. "When can I have it" is as visible as the price.
3. **The reason matters.** People choose by occasion, recipient and budget as often as by flower.

Customers mostly come from a phone: design 390 px first, then 1440 px. Languages: Ukrainian and English; Ukrainian text is the one to design with.

## Colours

The reference is [manus.im](https://manus.im/): a milky page, white surfaces, near-black text and buttons, a little light blue. The owner chose milk and light blue as the backgrounds and, later, dusty rose for buying.

| Name     | Value     | Use                                                                  |
| -------- | --------- | -------------------------------------------------------------------- |
| Milk     | `#F8F8F7` | Page background (the value of the reference)                         |
| White    | `#FFFFFF` | Cards, filters, header, form fields                                  |
| Sky      | `#EAF3FB` | Whole sections: "Today", campaigns, the default scene of a product   |
| Sky deep | `#D3E6F6` | Selected filters, delivery badges, soft gradients from Sky into Milk |
| Ink      | `#1A1A19` | Text, footer                                                         |
| Stone    | `#5E5E5B` | Secondary text                                                       |
| Blue     | `#1F5F99` | Links, focus, selected states                                        |
| Rose     | `#9A5F6B` | The buy button and the cart counter                                  |
| Berry    | `#C2263F` | Discounts, the new price, form errors                                |

- Milk is the base and Sky is an event: about one section in three, or the page turns cold. Warmth comes from the photos.
- White and light blue flowers get lost on Sky: their photos use a darker or warmer background.
- A scene replaces Sky with its own tones. Milk, White, Ink, Rose and Berry stay.

## Screens

| Screen         | Main blocks                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Home           | Header with catalog menu, search, shop and cart; campaign banner; occasion tiles; product rows ("Today", "Sale", "Roses", "Up to a budget"); lifestyle banner between the rows |
| Catalog        | Breadcrumbs, subcategory chips, filters (side panel on desktop, bottom sheet on a phone), active filter chips, sorting, product grid, a promo tile inside the grid             |
| Campaign page  | Full-width cover, short text, end date, product sections by group, terms. One template for a promo, a sale and a season (Valentine's Day, 8 March, Mother's Day, peony season) |
| Product        | Gallery, price and old price, size choice, composition, nearest delivery and pickup, shops that have it, card message hint, add-ons (vase, sweets), similar products           |
| Cart           | Lines, promo code, add-ons, total                                                                                                                                              |
| Checkout       | Pickup or courier, date and slot, recipient, card message, payment                                                                                                             |
| Order, account | Order status and payment; orders, addresses, contacts                                                                                                                          |

Every screen also needs its empty, loading and error states, a product without a photo, and a product that is out of stock.

## Filters

Occasion, flower, colour, stem length, bouquet size, price, shop with the product in stock, available today, on sale. Each value shows its number of products. A chosen filter is a removable chip above the grid. All of it lives in the URL.

## Product card

Photo, name, price (with the old price and the discount when on sale), one time line ("Today from 16:00"), at most one badge, add to cart. Two cards per row on a phone.

## Media

| Kind      | Used for                                    | Format                                                                                        |
| --------- | ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Product   | Cards, gallery                              | 4:5, one light, one background and one angle for the whole catalog                            |
| Lifestyle | Campaign covers, banners, tiles in the grid | People with bouquets, couples, a gift being given. Desktop 21:9 and a separate phone crop 4:5 |

- Pictures are generated with AI and change often, so text and buttons are never part of the picture: they are laid over it, in a calm area left for them, readable on any photo.
- **A product photo shows what the customer receives.** It is generated from the composition of the bouquet (the same flowers, count, colours and size) and approved by a florist. Lifestyle pictures are free of this rule, unless they show a product with a price.
- A short note on the product page says that flowers are alive and may differ slightly from the photo.

- Pictures made with AI keep the metadata tag that says so: Google Merchant Center requires it for product images.

## Signature: the scene of a product

The catalog stays a plain marketplace. A product page becomes a small world of its own: the bouquet has a **scene**, and the page takes its light, palette, pictures and words from it.

A scene is a set prepared before publishing:

- a cover without people and one or two lifestyle pictures, each in a desktop and a phone crop;
- a palette of three tones taken from the bouquet: cover background, soft sections, decoration;
- a short text;
- variants by occasion: the same bouquet opened from "Love" shows a couple, from "Birthday" a party, from "Thanks" a parent. Without an occasion the default variant is shown.

Around the scene:

- **The gift in the room:** the bouquet on a table and in hands, so S, M and L are compared by real size.
- **The life of the bouquet:** how it looks on day 1, 3 and 5, with care advice.
- **The photo before dispatch:** the customer sees the real bouquet in the order. It is the proof that the AI pictures are honest.

Rules:

- The buy button, price, errors and selected states keep the same colours in every scene. Text contrast is at least 4.5:1.
- The first screen always holds the photo, price, size, nearest delivery and the buy button. The scene never pushes them down.
- Scenes are prepared and approved in advance, never generated while a visitor waits. A product without a scene uses the neutral theme.
- The address of the page does not change with the occasion for search engines: one canonical URL per product.

What others do was checked on 2026-12-24 from the page text of four florists (flowers.ua, dicentra.ua, bloomandwild.com, interflora.co.uk): none described a scene or an occasion variant on a product page. Bouquet visualizers with AI exist elsewhere, and so do product pages coloured after the product. The new part is the combination, driven by the occasion.

## What the API cannot fill yet

Checked against the code on 2026-12-24. The design may use these blocks; each needs a backend feature first.

| Block                                        | Today                                                                                                    |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Campaign pages; content of the home page     | The sections exist (STF-06), their content is in code: no content module, no screen in the admin         |
| Old price and discount on a card             | Promotions work only through a promo code at checkout; no old price on a product                         |
| Counts per filter value; popular first       | Price filter and sorting by price exist (STF-10); values that find nothing are off, without numbers      |
| Occasion and flower as filters together      | Both exist as category trees, but a listing accepts one category at a time                               |
| "Today from 16:00" on a card                 | Slots are known at checkout, not in the catalog                                                          |
| "Fresh today", markdown of ageing flowers    | Stock batches have a receipt date; the storefront does not get it, no markdown rule                      |
| Add-ons; hand-picked similar products        | No links between products: the page shows others of the same category. The composition is there (STF-07) |
| Scene of a product and its occasion variants | Nothing: a product has only a flat list of photos                                                        |
| Photo of the finished bouquet in the order   | Nothing: orders have no photos                                                                           |
| AI tag in a picture                          | Upload removes all metadata, this tag too                                                                |
| Several sizes of one picture                 | One WebP up to 2048 px for every screen: too heavy for a dense grid on a phone                           |
