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

| Token                        | Value                | Use                                                      |
| ---------------------------- | -------------------- | -------------------------------------------------------- |
| `milk`                       | `#f8f8f7`            | Page background                                          |
| `sky`, `sky-deep`            | `#eaf3fb`, `#d3e6f6` | Blue surfaces; the catalog button, the button of a card  |
| `mist`, `line`, `field`      | greys                | Quiet surfaces, dividers, borders of form fields         |
| `ink`, `stone`               | `#1a1a19`, `#5e5e5b` | Text and the footer; secondary text                      |
| `blue`                       | `#1f5f99`            | Links on hover, focus, the chosen value                  |
| `rose`, `rose-tint`          | `#9a5f6b`, `#f5e8eb` | Buying: the buy button, the cart counter, the active tab |
| `berry`                      | `#c2263f`            | Discounts, the new price, form errors                    |
| `rounded-control/card/panel` | 10, 14, 18 px        | Buttons and fields; cards; large panels                  |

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
| Home page                  | has the tokens and the cards, not the sections                                                                                                 | STF-06 |
| Product page               | has the tokens, not the layout                                                                                                                 | STF-07 |

## Left out: no data

A block the API cannot fill is not shown, and there is no link to a page that does not exist:

- delivery time on a card, old price and discount, the sold-out state with "Notify me";
- photos of categories, the promo picture of the menu, the promo line of the phone header;
- the links "Today", "Up to 1000 ₴" and "Sale";
- the information pages of the footer (delivery and payment, returns, contacts).

The backend each block needs is listed in the [brief](../../product/storefront-design-brief.md#what-the-api-cannot-fill-yet).

## Not drawn yet

The canvas has no listing with filters, cart, checkout, account or order page (STF-08). They use the tokens and the shared buttons and keep their former layout. Also ours, not from the canvas: the account link in the header, the language select in the footer, and the "Filters" button that folds the filter form on a phone.
