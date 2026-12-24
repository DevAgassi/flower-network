---
title: Storefront design
module: storefront
kind: reference
audience: [developer]
---

# Storefront design

How the design of the storefront is carried into code. The source of truth is the public canvas [Flower Network: storefront](https://claude.ai/artifact/BAHyaq5uAHiz2YUgM8sf7m) in Claude Design; the code follows it. What it had to achieve is in the [design brief](../../product/storefront-design-brief.md).

## Tokens

All in [`styles.css`](../../../apps/web/src/styles.css) as a Tailwind `@theme`, so a colour is a class (`bg-milk`, `text-stone`).

| Token                        | Value                           | Use                                                      |
| ---------------------------- | ------------------------------- | -------------------------------------------------------- |
| `milk`                       | `#f8f8f7`                       | Page background                                          |
| `sky`, `sky-deep`            | `#eaf3fb`, `#d3e6f6`            | Blue surfaces; the catalog button, the button of a card  |
| `mist`, `line`, `field`      | greys                           | Quiet surfaces, dividers, borders of form fields         |
| `ink`, `stone`               | `#1a1a19`, `#5e5e5b`            | Text and the footer; secondary text                      |
| `blue`                       | `#1f5f99`                       | Links on hover, focus, the chosen value                  |
| `rose`, `rose-tint`          | `#9a5f6b`, `#f5e8eb`            | Buying: the buy button, the cart counter, the active tab |
| `tone-sky/love/birthday`     | `#cfe3f5`, `#e6c5cb`, `#f3d3a8` | The surface behind a photo or in its place               |
| `berry`                      | `#c2263f`                       | Discounts, the new price, form errors                    |
| `rounded-control/card/panel` | 10, 14, 18 px                   | Buttons and fields; cards; large panels                  |

- Utilities: `section-title` (heading of a page or a section), `page-column` (1440 px column with the side margins), `swipe-row` (a row that scrolls sideways).
- Buttons are the three class names of [`button-class.ts`](../../../apps/web/src/components/button-class.ts): `buy` (one per screen), `soft`, `plain`. They are class names because a button is a `<button>` in one place and a `<Link>` in another.
- Breakpoint between the phone and the computer layout: `md` (768 px). The design has two widths, 390 and 1440 px; what lies between is ours.
- The neutral scale and red of Tailwind are mapped to these tokens, for pages the design does not cover yet.

## Fonts

Golos Text for the interface, Literata for headings. The files are in [`fonts/`](../../../apps/web/src/fonts/) (variable `woff2`, Cyrillic and Latin subsets, SIL Open Font License beside them) and are served from our own origin: no request to a third party, nothing to add to a consent text, no second connection before the first text.

## What is in code

| Part of the design         | Code                                                                                                                                           | State  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Header, catalog menu       | [`site-header.tsx`](../../../apps/web/src/components/site-header.tsx), [`site-menu.tsx`](../../../apps/web/src/components/site-menu.tsx)       | STF-05 |
| Tab bar of a phone, footer | [`site-tab-bar.tsx`](../../../apps/web/src/components/site-tab-bar.tsx), [`site-footer.tsx`](../../../apps/web/src/components/site-footer.tsx) | STF-05 |
| Product card               | [`product-card.tsx`](../../../apps/web/src/components/product-card.tsx)                                                                        | STF-05 |
| Stores                     | [`stores.tsx`](../../../apps/web/src/routes/$locale/stores.tsx)                                                                                | STF-05 |
| Home page                  | [`sections/`](../../../apps/web/src/sections/), put together in [`index.tsx`](../../../apps/web/src/routes/$locale/index.tsx)                  | STF-06 |
| Product page               | [`product/`](../../../apps/web/src/product/) and sections, put together in [`$slug.tsx`](../../../apps/web/src/routes/$locale/p/$slug.tsx)     | STF-07 |

## Sections

Blocks of full width in [`apps/web/src/sections/`](../../../apps/web/src/sections/), made for any page: the home and product pages today, promo pages later.

| Section       | In the design | What it takes                                                                                 |
| ------------- | ------------- | --------------------------------------------------------------------------------------------- |
| `Hero`        | 10            | heading, text, up to 3 photos, a button, optionally options to choose from                    |
| `PhotoTiles`  | 11            | small tiles: photo and name                                                                   |
| `ProductRow`  | 08            | product cards, 5 or 4 by the width                                                            |
| `PhotoCards`  | 12            | large cards: photo, name, text, tone                                                          |
| `Banner`      | 03            | text over a tone, a light photo or a dark one (`onDark`), optionally a link                   |
| `ShopCards`   | 13            | stores with a line about their hours and a button                                             |
| `Questions`   | 15            | questions and answers, one open at a time                                                     |
| `BouquetLife` | 05            | steps with one of five drawings (`fresh`, `water`, `bloom`, `trim`, `dry`), title, text, tone |
| `Facts`       | 07            | one or two short tables: name, note, value; a table may have an anchor                        |
| `TextBlock`   | ours          | a heading with plain text next to it                                                          |

Rules of a section:

- **Everything comes through props, and the props are plain data** (they can be written as JSON), so content can later come from the admin. A section loads nothing and does not read the route. A link is `{ path, search }` with the locale in the path (`SectionLink`), because an address from data cannot be checked against the routes. `ProductRow` is the exception in part: its `ProductCard` takes the locale from the layout.
- `PageSections` sets the distance between sections (56 px on a phone, 96 px on a computer); a section has no outer margins.
- A section with nothing to show renders nothing, not an empty heading.
- A missing photo leaves the coloured surface. `tone` is one of `sky`, `love`, `birthday`; the home page deals the tones out in turn, because a category has no colour of its own.
- The first photo of `Hero` loads at once, all others on scroll.
- Sections with two columns become one below `lg` (1024 px): 768 px is too narrow for a 360 px heading column or a 56 px heading.

## Left out: no data

A block the API cannot fill is not shown, and there is no link to a page that does not exist:

- delivery time on a card, old price and discount, the sold-out state with "Notify me";
- on the home page: the budget choice, delivery "today", "can be picked up today" (the shops show opening hours instead), the photo before dispatch;
- on the product page: "Notify me", delivery "today", the card and add-ons (02), sizes in centimetres (04), the photo before dispatch (06), the picture and the tone changing with the occasion;
- the promo picture of the menu, the promo line of the phone header;
- the links "Today", "Up to 1000 ₴" and "Sale";
- the information pages of the footer (delivery and payment, returns, contacts).

The backend each block needs is listed in the [brief](../../product/storefront-design-brief.md#what-the-api-cannot-fill-yet).

## Not drawn yet

The canvas has no listing with filters, cart, checkout, account or order page (STF-08). They use the tokens and the shared buttons and keep their former layout. Also ours, not from the canvas: the account link in the header, and the language select in the footer.

The filter panel of a listing (STF-09, [`listing-filters.tsx`](../../../apps/web/src/components/listing-filters.tsx)) is ours too: a white card with groups that fold, the number of chosen values on Sky deep, and a "Filters" button that opens the panel on a phone. Its fields are the utilities `check-box` and `radio-dot` in `styles.css`; the cart, checkout and sign-in can take them in STF-08. The price group with its two fields and the order select above the products (STF-10), and the category groups with indented subcategories (STF-11), are ours as well.
