---
title: Storefront catalog pages
module: storefront
kind: reference
audience: [developer]
---

# Storefront catalog pages

What a customer sees: category and product pages, search, option filters, sitemap, and the cart and checkout. A public read-only catalog API, the store directory of the locations module, and the pages in [`apps/web`](../../apps/web.md).

Roadmap: STF-01 ([#52](https://github.com/DevAgassi/flower-network/issues/52)), STF-02 ([#53](https://github.com/DevAgassi/flower-network/issues/53)), STF-03 ([#60](https://github.com/DevAgassi/flower-network/issues/60)), STF-04 ([#193](https://github.com/DevAgassi/flower-network/issues/193), API outages), STF-05 ([#250](https://github.com/DevAgassi/flower-network/issues/250), [design](design.md)), STF-07 ([#252](https://github.com/DevAgassi/flower-network/issues/252), product page), STF-09 ([#257](https://github.com/DevAgassi/flower-network/issues/257), filters), STF-10 ([#259](https://github.com/DevAgassi/flower-network/issues/259), price and sorting), STF-11 ([#261](https://github.com/DevAgassi/flower-network/issues/261), categories as filters), STF-12 ([#266](https://github.com/DevAgassi/flower-network/issues/266), structured data), PAY-01 ([#63](https://github.com/DevAgassi/flower-network/issues/63), payment step) in [ROADMAP.md](../../../ROADMAP.md) · Code: controller in [`apps/api/src/storefront/`](../../../apps/api/src/storefront/), `storefront.service.ts` and `storefront.contract.ts` in [`apps/api/src/catalog/`](../../../apps/api/src/catalog/), [`apps/web/src/`](../../../apps/web/src/) (`catalog/`, `product/`, `cart/`, `checkout/`, `seo/`, `routes/$locale/`)

## Visibility

A **storefront variant** is a live, sellable ([`sellableVariants`](../catalog/products.md#master-variant): the non-master variants, or the master when there are none), priced variant of a live product with status `active`. A product is visible with at least one storefront variant. Draft and deleted products, unpriced products and products whose only priced variant is a hidden master are absent from lists and answer `404`.

## API

All endpoints are `@Public()` (tag `storefront`). Code: [`storefront.controller.ts`](../../../apps/api/src/storefront/storefront.controller.ts), [`storefront.service.ts`](../../../apps/api/src/catalog/storefront.service.ts), [`storefront.contract.ts`](../../../apps/api/src/catalog/storefront.contract.ts).

`locale` is the [content locale query parameter](../platform/localization.md#the-locale-query-parameter): missing or unsupported means base content, never an error. Names, descriptions and alt texts fall back per field.

| Endpoint                          | Returns                                                                                                                                                                                                                                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /storefront/taxonomies`      | Every live taxonomy in position order, each with its live taxons depth-first: `id`, `parentId`, `slug`, `path`, `name`, `description`, `photo` (`url`, `width`, `height`, or null), `position`, `depth`.                                                                                                              |
| `GET /storefront/option-types`    | Live option types in position order with live values: `id`, `slug`, `name`.                                                                                                                                                                                                                                           |
| `GET /storefront/products`        | Cursor page of visible products: `id`, `slug`, `name`, `image` (first photo: `url`, `width`, `height`, `alt`, or null), `priceMin`, `priceMax` (money strings, over all storefront variants, not only the ones a filter matched).                                                                                     |
| `GET /storefront/products/{slug}` | One product: `id`, `slug`, `name`, `description`, `media`, `optionTypes` (only types and values used by its storefront variants), `variants` (`id`, `sku`, `kitType`, `optionValueIds` in type order, `price`, `components`), `taxons`, `updatedAt`. `404` when not visible.                                          |
| `GET /storefront/filters`         | Which filter values still find a product: `optionTypeIds`, `optionValues`, `locations` (STF-09), the price range `priceMin`, `priceMax` (STF-10), `taxonomyIds`, `taxons` (STF-11). A value is `{ id, products }` with the number of products it finds; `total` and `totalInAllStores` count the whole list (STF-08). |
| `GET /storefront/variants`        | Name, options, photo and product page of the given variants (`ids`, 1–100), for the lines of a cart or an order (STF-08): `id`, `productSlug` (null when the storefront has no such page), `productName`, `options`, `image`. Also answers for a variant that is no longer sold; no price, no stock.                  |
| `GET /storefront/sitemap`         | Cursor page of visible products: `id`, `slug`, `updatedAt`. `limit` 1–1000, default 1000.                                                                                                                                                                                                                             |
| `GET /storefront/locations`       | Active stores for the checkout and the order page; lives in the [locations module](../locations/locations.md#storefront-directory).                                                                                                                                                                                   |

`GET /storefront/products` query:

- `limit`, `cursor`: cursor pagination ([API contract](../platform/api-contract.md)).
- `sort` (STF-10): `newest` (default), `price_asc` or `price_desc`. By price means by the lowest price of the product over all its storefront variants, the "from" price of the card, in both directions; equal prices are newest first. The cursor of a list by price is `<price>_<id>`, so the next page starts at the right place even when that product has changed its price or is gone ([`product-cursor.ts`](../../../apps/api/src/catalog/product-cursor.ts)). A cursor of another `sort` is `400`: it would skip products silently.
- `priceFrom`, `priceTo` (STF-10): minor units, both ends included. The same variant must fit the price, `optionValueIds` and `locationId`. A card can therefore show a "from" price below `priceFrom`: a dearer variant matched.
- `taxonId`: the taxon and its subtree (`ltree <@`, shared helper `inTaxonSubtree`). An unknown id is `400`. It is the category of the page and always applies.
- `taxonIds` (STF-11): comma-separated, 1–20, on top of `taxonId`. For every taxonomy named, the product is in one of the given taxons or below it: OR inside a taxonomy, AND across taxonomies ("roses or tulips" and "birthday"). Unknown and deleted ids are treated as in `optionValueIds`.
- `optionValueIds`: comma-separated, 1–20. A product matches when ONE of its storefront variants has, for every option type named, one of the given values: OR inside a type, AND across types. Unknown or deleted ids (or values of a deleted type) are ignored; when every id is, the page is empty rather than unfiltered.
- `q`: 2–100 characters, case-insensitive match on the name in the requested locale (translated or base). `%` and `_` are literal (`likePattern`, shared with the staff list).
- `locationId` (STF-02): only products with a storefront variant available (> 0, [rules](../inventory/availability.md#rules)) in that store. The same variant must match `optionValueIds` (a red variant in stock there, not a red one plus another in-stock one). `400` when the id is not an active store (kind `store`, status `active`), like an unknown `taxonId`. `priceMin` and `priceMax` stay over all storefront variants. Combines with the other filters and the cursor by AND.

`GET /storefront/filters` takes the same filters, without paging. Option types and taxonomies are both groups of values. A value is checked together with `taxonId`, `q`, the store, the price and the chosen values of the other groups, not of its own: inside a group values add up, so "white" stays on offer while "red" is chosen. A taxon is on offer when it or a taxon below it has a product. A store is checked together with everything but the chosen store, and `priceMin` and `priceMax` together with everything but the chosen price (null when nothing is found). As in the list, one variant has to satisfy it all. `optionTypeIds` and `taxonomyIds` depend on `taxonId` and `q` only. The rule is the pure `usableFilters` in [`usable-filters.ts`](../../../apps/api/src/catalog/usable-filters.ts), over the variants of all matching products and the stock of every active store (`availableVariantIdsByLocation`). The numbers count products, not variants, and follow the same rule as the value itself. `total` is the length of the list with all filters, `totalInAllStores` the same without `locationId`: the number next to "All stores".

The product `taxons` list holds `id`, `taxonomyId`, `taxonomySlug`, `path`, `name` of live taxons of live taxonomies. Product `media` items: `id`, `url`, `width`, `height`, `alt`, `variantId`; photos bound to a variant that is not a storefront variant (a hidden master, an unpriced variant) are left out.

Variant `components` say what a bouquet is made of: `name`, `options` (names of its option values) and `qty`, in recipe order, empty for a variant that is not a kit. Ids, SKUs and prices of the parts are left out on purpose: a part may be a product the storefront does not show.

`StorefrontController` lives in the composition module [`apps/api/src/storefront/`](../../../apps/api/src/storefront/storefront.module.ts), which imports the catalog, inventory and locations modules (`InventoryModule` imports `CatalogModule`, so catalog cannot call inventory). `StorefrontCatalogService` stays in catalog; its `listProducts` takes an optional allow-list of variant ids (`= ANY($1::uuid[])` inside the variant `EXISTS`; an empty list is an empty page). With `locationId` the controller fills it from `AvailabilityService.availableVariantIds`.

Tests: [`storefront.spec.ts`](../../../apps/api/src/catalog/storefront.spec.ts), [`storefront.e2e-spec.ts`](../../../apps/api/test/storefront.e2e-spec.ts).

## Pages

Every page lives under `/{locale}/`, where `locale` is exactly a value of `LOCALES` (anything else is `404`). `/` redirects (302) to the preferred locale: cookie, `Accept-Language`, network default, `DEFAULT_LOCALE` ([Localization](../platform/localization.md#choosing-the-locale)).

| URL                                          | Page                                                                                                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/{locale}`                                  | Home by the design: seven [sections](design.md#sections), see [Home page](#home-page).                                                                      |
| `/{locale}/products`                         | All products. The header search lands here with `?q=`.                                                                                                      |
| `/{locale}/{taxonomy}/{taxon path segments}` | A category (`/uk/categories/flowers/roses`): breadcrumbs, child chips, products of the subtree. The path is resolved from the taxonomies; unknown is `404`. |
| `/{locale}/p/{slug}`                         | A product by the design, see [Product page](#product-page).                                                                                                 |
| `/{locale}/stores`                           | Active stores: address, phone, hours, and a button to the products of the store.                                                                            |
| `/{locale}/cart`                             | The cart: lines, quantities, store choice. Private, `noindex`.                                                                                              |
| `/{locale}/checkout`                         | Checkout form. Private, `noindex`.                                                                                                                          |
| `/{locale}/orders/{token}`                   | Order status for the guest link. Private, `noindex`.                                                                                                        |
| `/sitemap.xml`, `/robots.txt`                | Server routes, no locale prefix.                                                                                                                            |

- The `/$locale` layout route loads the i18n state, the taxonomies and the active stores, reloaded on navigation after 5 minutes (`staleTime`); the root shell takes `<html lang>` from it.
- **A category has no prefix of its own** (STF-07), so its tree must not be named like a page: `cart`, `products` and the others are refused as the slug of a taxonomy (`STOREFRONT_PAGES` in [`catalog.contract.ts`](../../../apps/api/src/catalog/catalog.contract.ts), `400`). A new page is added there and to `PAGE_TABS` in [`navigation.ts`](../../../apps/web/src/catalog/navigation.ts); a unit test compares both with the route files.
- Option buttons on a product page choose the variant through `?variant=<uuid>` (`pickVariant`).
- Prices are formatted by the server functions (`priceMinText` on cards, `priceText` on variants), never in components: Node and the browser ship different CLDR data, and text formatted on both sides breaks hydration ([journal](journal.md)).
- Listing pages have typed search params: `q` (2–100), `options` (comma-separated option value uuids: lowercase, deduplicated, sorted, at most 20), `categories` (taxon uuids, written the same way), `from` and `to` (price in whole units of the currency, up to 7 digits, the lower one first), `sort` (`price_asc`, `price_desc`; absent is newest first), `store`, and `cursor`, kept only when it fits `sort`. `parseListingSearch` drops invalid values and never errors; the routes use `validateListingSearch`, which names every key, or the router would keep the bad value ([journal](journal.md)). The address with a dropped value redirects to the clean one. A page with any of them is `noindex` (`isListingView`). The filter panel and the Next / First page links only change the URL; the loader depends on the search. Page size is 24.
- **Filter panel** (STF-09, [`use-listing-filters.ts`](../../../apps/web/src/catalog/use-listing-filters.ts)): a tick and a store apply at once, a text 400 ms after the last letter or on Enter; there is no "Apply". The URL stays the source of truth, but it is late, so the panel keeps its own copy of the choice, and quick ticks build on that copy. A URL changed from outside (Back, the header) replaces the copy. Every tick is a step of Back, one typed text is one step. A text that waits is dropped when the visitor leaves the page. A choice made before hydration is read from the form and applied. With 20 categories or 20 option values chosen the other checkboxes of that kind are off.
- **Categories in the panel** (STF-11): every category tree is a group above the stores, with subcategories indented, except the tree of the page itself, whose subcategories are links above the products (`filterTrees`). A tick includes everything below it, so a tick on a parent takes off the ticks of its subcategories and the reverse (`toggleCategory`). The loader drops ids the panel cannot show, deleted ones or those of the page's own tree (`shownCategories`): the visitor would not see why products are missing.
- **Values that find nothing are off** (STF-09): the loader reads `GET /storefront/filters` next to the products. A chosen value stays on, so it can be taken back. A group (an option type or a category tree) that no product of the page's category or of the search has is not shown, unless a value of it is chosen; a group that is empty only because of other choices stays, grey, so that groups do not jump while the visitor ticks. When that request fails, every value is offered and the products are still shown. The store select of the header follows the same answer on a listing; on other pages it asks once per 5 minutes for the whole catalog (on a computer only: a phone has no such select).
- **Price and order** (STF-10): two fields for whole numbers, which apply like the text; an emptied field applies at once. Under them is the range of prices the other filters leave. With "from" above "to" the URL gets them swapped, the fields stay as typed. The server functions turn the numbers into minor units of the network currency. The order is a select above the products ([`listing-sort.tsx`](../../../apps/web/src/components/listing-sort.tsx)); it applies at once and is not a filter: Reset clears the text, the categories, the options and the price, and keeps the store and the order.
- Filter groups fold; on a computer all are open at the start, on a phone the panel opens with only the groups that have a choice unfolded. What is folded is not stored.
- **Above the products** (STF-08): the number of products, the order, and a chip for every applied filter ([`listing-chips.tsx`](../../../apps/web/src/components/listing-chips.tsx)) that takes it back. The chips follow the URL, not the text being typed. An empty list says why (the filters, the store, or no products at all) and has a button that leads out of it.
- `store` (STF-02): a lowercase store uuid. The loader reads the active stores (`getActiveStores`, no private headers, so pages stay cacheable) and drops a `store` that is not among them (`activeStoreId`): an old link to an archived store shows the unfiltered page, not an error. The store group of the filter panel ("All stores" plus the active stores) sets it; the panel, Reset, Next / First and the category chips keep it. A page with `store` is `noindex`.
- **Remembered store** (STF-09, [`chosen-store.ts`](../../../apps/web/src/catalog/chosen-store.ts)): the choice is kept in `localStorage` (`flower_store`), not in a cookie, so pages do not depend on it and stay cacheable. A listing still shows what its URL says. The memory only fills in `?store=`: a search middleware of the listing routes adds it to every navigation that names no store, and the first page of a tab without `store` is replaced by the address with it. Not with a `cursor`, which belongs to its own list. The memory follows the address of the listing, so "All stores", a link with another store and Back all change it. Each tab reads it once, so another tab does not change the products of this one.
- The store select of the header changes `?store=` on a listing and keeps its filters; on any other page it shows the remembered store, and a choice opens `/products` of that store.
- **Navigation** (STF-05): on a computer the header holds the catalog menu, search, store, cart and account, with a row of categories below; on a phone the header holds the menu and the account, and a tab bar at the bottom holds home, catalog, search, stores and cart. The menu and the search field belong to the address they were opened on, so any navigation closes them ([`route.tsx`](../../../apps/web/src/routes/$locale/route.tsx)). Menu columns come from the taxonomies (`menuGroups` in [`navigation.ts`](../../../apps/web/src/catalog/navigation.ts)).
- **Button of a card** (STF-05): different prices mean a choice, so the button opens the product page. With one price it reads the product on the click: one variant goes to the cart, several open the product page. The listing API does not return the number of variants.

Code: [`catalog.functions.ts`](../../../apps/web/src/catalog/catalog.functions.ts) (server functions over the API), [`catalog-paths.ts`](../../../apps/web/src/catalog/catalog-paths.ts) (pure helpers: `parseListingSearch`, `validateListingSearch`, `priceRange`, `normalizeOptions`, `categorySplat`, `findCategory`, `taxonTrail`, `childTaxons`, `pickVariant`, `activeStoreId`).

## Home page

STF-06, [`index.tsx`](../../../apps/web/src/routes/$locale/index.tsx). The route gives data to the sections; the pure part is [`home-content.ts`](../../../apps/web/src/catalog/home-content.ts).

| Section      | Content                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| First screen | Texts, up to 6 occasions to choose from, up to 3 photos of real products (first those not in the row below) |
| Categories   | Top level of the tree with the slug `categories`, first 6 by position                                       |
| New products | The 5 newest, 4 on a narrower screen                                                                        |
| Occasions    | Top level of the tree with the slug `occasions`, first 3 by position, with photo and text                   |
| Banner       | Text on a coloured surface                                                                                  |
| Shops        | The first 4 active stores and when each is open next; more stores add a link to all                         |
| Questions    | Pickup, delivery time, card, ordering without an account                                                    |

- A network without one of the two trees, without products or without stores has no such section.
- Texts are in the message catalogs (`home`). They promise only what the system does: when a rule changes (guest orders, delivery slots, cards), check them.
- "Today until 20:00" comes from `nextOpening` in [`store-hours.ts`](../../../apps/web/src/catalog/store-hours.ts) and the clock of `getNetworkClock`: the server gives the weekday and the time of the network time zone, because the clock and the zone of the visitor may be others.

## Product page

STF-07, [`$slug.tsx`](../../../apps/web/src/routes/$locale/p/$slug.tsx). The first screen is in [`product/`](../../../apps/web/src/product/), the rest are [sections](design.md#sections).

| Part             | Content                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Photo            | The photos of the product, those of the chosen variant first. They change by themselves only after the visitor presses Play         |
| Full screen      | A native modal `<dialog>`: arrow keys, swipe, small photos; Escape closes it and the focus goes back                                |
| Occasions        | Links to the taxons of the tree `occasions` the product is in                                                                       |
| Card             | Name, price, options, stock, quantity and the buy button. Sold out in every store: the button is off                                |
| Buy bar          | On a phone, above the tab bar, once the button of the card is out of sight. Quantity and result are shared with the card (`useBuy`) |
| Description      | Only when the product has one                                                                                                       |
| Composition      | The `components` of the chosen variant; none for a product that is not a bouquet                                                    |
| Where to pick up | Every active store: pieces of the chosen variant and when the store is open next                                                    |
| At home          | Care advice for days 1, 3 and 5; only for the top categories `bouquets` and `flowers` (`careOf`)                                    |
| Similar          | Up to 5 other products of the first category of the product, newest first                                                           |

- The stock is read on the client after hydration (`useShopStock`: `getVariantStock` over `GET /availability`), like the cart badge, so the product HTML stays cacheable and the stock fresh. It follows `?variant=`. When it cannot be read, the card says so and the button stays on: the checkout checks the stock again.
- With the stock the server sends its clock, for the same reason as on the [home page](#home-page).
- The view is keyed by the product: another product starts with its own quantity, photo and result. A choice of a size keeps the photo unless the variant has photos of its own (`galleryKey`).

## Cart and checkout

STF-03. Code: [`cart/`](../../../apps/web/src/cart/), [`checkout/`](../../../apps/web/src/checkout/), [`cart.functions.ts`](../../../apps/web/src/cart/cart.functions.ts), [`checkout.functions.ts`](../../../apps/web/src/checkout/checkout.functions.ts). API side: [Cart](../cart/cart.md), [Orders](../orders/orders.md).

### Cart

- The cart token lives in the httpOnly cookie `flower_cart`: `SameSite=Lax`, `Path=/`, 30 days, `Secure` when `SITE_URL` is https ([`cart-cookie.ts`](../../../apps/web/src/cart/cart-cookie.ts)). Only server functions read and write it; the token never reaches the browser's scripts.
- **Which cart** (IAM-07). [`cart-access.server.ts`](../../../apps/web/src/cart/cart-access.server.ts) is the one place that decides it; every cart and checkout server function asks it. Signed out: the guest cart of the cookie. Signed in: the [cart of the account](../cart/cart.md#account-cart), sent with the customer token only.
- Both cookies present (the visitor has just signed in): the first cart request merges the guest cart into the account (`POST /cart/merge`) and drops `flower_cart` after the API answered. A failed merge keeps both cookies, so the next request repeats it. Merging at sign-in instead would lose the guest cart when that one call failed.
- The API ended the session (`401`): `flower_customer` is dropped and the visitor goes on as a guest.
- The cart is created lazily, by the first write (add to cart). When the API answers `404` (or `400`) for a guest token, the cookie is cleared and the visitor starts empty; a write on a gone cart opens a new one.
- Sign-in, sign-out and account deletion refresh the badge. Sign-out first moves a guest cart that an earlier merge failed on, so its lines wait in the account; if that fails too, the cart stays with the browser. Account deletion also drops the guest cart cookie. The cart page uses `staleReloadMode: 'blocking'`, so it never shows the cart of a customer who has signed out. An empty cart offers a signed-out visitor to sign in.
- The header badge fetches the cart on the client only, after hydration (`useCartQuery`), so catalog pages still do not read cookies and stay cacheable.
- Add to cart reads the cart, then sets the line to current + quantity, capped at 99 (`PUT /cart/items/{variantId}`). The API has no atomic increment, so two quick clicks can lose one increment.
- All cart and checkout server functions answer `Cache-Control: private, no-store`.

- **Page** (STF-08): lines with a photo and options (`GET /storefront/variants`, [`variant-cards.server.ts`](../../../apps/web/src/catalog/variant-cards.server.ts); without its answer a line shows its name only), the store, the promo code and the totals. On a phone the total and the button stay above the tab bar. A cart that cannot be ordered yet has its button off with the reason under it, and the lines to put right say what is wrong.

### Checkout

- The form takes the contact (name, phone, optional email), courier (first, and chosen when it can be ordered) or pickup, and for a courier the address and a pin on a Leaflet map. Tiles come from `MAP_TILE_URL` ([configuration](../platform/configuration.md#variables)). There is no geocoding: the customer types the address and places the pin.
- **Address book** (IAM-06, [Customers](../customers/README.md#address-book)). A signed-in customer can pick a saved address (fills the text and moves the pin) and a saved recipient (fills name and phone); nothing is picked for them. The chosen entry is derived from the fields (`findSavedAddress`, `findSavedRecipient`), so any edit makes it a new one. A new entry has a tick **Save to my account** ([`keep-in-account.tsx`](../../../apps/web/src/checkout/keep-in-account.tsx)): it is saved after the order is placed, and a failed save never fails the order. With a full list (`MAX_SAVED_ENTRIES`) a text says so instead of the tick.
- Shipping options are re-read from the API when the pin moves, debounced 300 ms; a latest-request guard drops answers of older requests.
- The button is never off: pressed too early, it shows the errors at the fields and moves the focus to the first of them ([`checkout-logic.ts`](../../../apps/web/src/checkout/checkout-logic.ts), `validateCheckout`).
- Delivery slots are grouped by day in the network time zone: a row of days, under it the times of the chosen day ([`slot-picker.tsx`](../../../apps/web/src/checkout/slot-picker.tsx)). Distance, money and slot texts are formatted on the server (same CLDR reason as prices).
- Optional recipient (name, phone), card message and the anonymous flag ([Shipments](../fulfillment/shipments.md)).
- **Payment step** (PAY-01). The methods come from `GET /payments/methods` (`getPaymentMethods`); `paymentOptions` offers `online` only when the API lists it and `in_store` only for pickup, and `defaultPaymentMethod` picks online first. A courier order with no online payment available shows an explanation and cannot be placed (`deliveryNeedsOnline`). The chosen method goes in `POST /orders` as `paymentMethod`.
- After an `online` order is placed, the checkout starts the payment at once (`startPayment`, `POST /orders/guest/payments`) and then opens the status page. If the provider answers with a redirect URL, the browser goes there, but only when the URL is `http` or `https` (`safeRedirectUrl`, never `javascript:` or the like); otherwise the status page opens. A failed start is not fatal: the status page offers "Pay now".
- `409` (and `400`) from `POST /orders` is mapped by `checkoutErrorCode` from the API message text to a localized code (`cart_not_ready` (also for the `Insufficient stock` refusal of the reservation), `out_of_zone`, `below_minimum`, `slot_unavailable`, …); unknown messages become `invalid` (`400`) or `unknown`.
- The order names the cart on the screen (`cart: { id, revision }`). `409 CART_CHANGED`, and a cart that is gone without an order (`404`: expired, or merged into the account), become `cart_changed`: the page loads the cart again, keeps the typed fields, shows a message, and the customer presses the button again; without a cart to order the loader leads to the cart page. A cart already ordered on another device opens that order ([idempotency](../orders/orders.md#idempotency)). A session that ended meanwhile (`signed_out`) leads to the sign-in page and back to the checkout.

### Order status page

`/{locale}/orders/{token}` shows the guest view of an order: number, the way of the order as steps, store, method, slot, lines with photos, totals. The steps are the states it has been in with their times (`history`) and those ahead ([`order-steps.ts`](../../../apps/web/src/checkout/order-steps.ts)); an order that was cancelled or returned has nothing ahead. The delivery cost is one line, so the `shipping` adjustment is not listed again. While the order is `ready_for_pickup` it shows "Pick up by …" from `pickupExpiresAt`. Staff-only data is not part of it. It also shows the payment method and state (not the "awaiting payment" of a closed order, `paymentMatters`). On a phone the payment comes first while it is awaited. While the order awaits its payment (online, `placed`, payment `pending` or `failed`, deadline ahead) it shows the payment deadline and a **Pay now** button, one per provider, that calls `startPayment` (redirect rules as above); after a failed payment it shows a failure message and the button stays for a retry. An unpaid online order is cancelled by the API after the deadline ([Payment expiry](../orders/order-states.md#payment-expiry)). The token is in the storefront URL by decision: the guest link is the customer's only handle on the order. The page is `noindex` and its `head` calls `seoHead` without `path`, so there is no canonical, `hreflang` or `og:url` that would repeat the token.

## Account

IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67)), IAM-05 ([#183](https://github.com/DevAgassi/flower-network/issues/183)). Optional: checkout still works as a guest. API side: [Customers](../customers/README.md). Code: [`account/`](../../../apps/web/src/account/), [`routes/$locale/account/`](../../../apps/web/src/routes/$locale/account/).

- The customer token lives in the httpOnly cookie `flower_customer`: `SameSite=Lax`, `Path=/`, 30 days, `Secure` on https ([`customer-cookie.ts`](../../../apps/web/src/account/customer-cookie.ts)). Only server functions ([`account.functions.ts`](../../../apps/web/src/account/account.functions.ts)) and the server-only helper [`customer-session.server.ts`](../../../apps/web/src/account/customer-session.server.ts) read it and send it as `X-Customer-Token`. A `401` clears it; `signOut` always clears it, even when the API call fails.
- `/{locale}/account/sign-in`: email or phone, then "check your email" or phone (the link is valid 15 minutes) with "send again". The loader (`getSignInOptions`) asks the API which methods are on: with one there is no choice, with none a text says that sign-in is off. When the API names a [captcha](../customers/README.md#captcha), [`use-captcha.tsx`](../../../apps/web/src/account/use-captcha.tsx) shows the Turnstile widget. The send buttons wait for its token and every submit asks for a new one, because a token works once. A blocked or failed widget, or one that stays silent for 20 seconds, shows a message with **Try again**. Cloudflare's script is loaded on this page only, from their address ([`turnstile.ts`](../../../apps/web/src/account/turnstile.ts)): they forbid hosting a copy. A future Content-Security-Policy must allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`. A `redirect` param is accepted only as a same-site relative path (`safeRedirectPath`) and goes to the API as `returnTo`.
- `/{locale}/account/sign-in/confirm#<token>` (file `sign-in_.confirm.tsx`; the underscore keeps it from nesting in the sign-in page): reads the token from the fragment after mount and removes it from the address bar (`history.replaceState`). It signs in only when the visitor presses the button (mail scanners open links), then goes to the sanitized `returnTo` or the account. An invalid or used link shows a message and a link to request a new one; a visitor who is already signed in goes on to the account. `noindex`.
- `/{locale}/s#<token>` ([`s.tsx`](../../../apps/web/src/routes/$locale/s.tsx)): the short address in a phone message, which is billed by length. It redirects to the confirm page; the browser carries the fragment over, the server never sees it.
- `/{locale}/account`: profile (name, phone, language), saved addresses and recipients with add, edit and delete ([`address-book.tsx`](../../../apps/web/src/account/address-book.tsx), [`address-book.functions.ts`](../../../apps/web/src/account/address-book.functions.ts); the address form uses the map of the checkout, which starts at a store of the network), the orders with links to `/{locale}/orders/{token}` and "load more", sign out, and delete account with a confirmation (an account with both contacts asks to sign in again by the email first). Both this page and checkout use `staleReloadMode: 'blocking'`: they start their fields from loader data, so a return by a link must never render the data of the last visit ([journal](journal.md)).
- Contacts (IAM-09, [#236](https://github.com/DevAgassi/flower-network/issues/236)): the account page shows the email and the phone that sign in, **Add** for the missing one when the API can send it a link, and a button to remove one of two, which asks once more ([`contacts.tsx`](../../../apps/web/src/account/contacts.tsx), [`contacts.functions.ts`](../../../apps/web/src/account/contacts.functions.ts)). When the session is too old for a change, a link to sign in again stands in place of the form or the button. The rules are the API's: [Contacts](../customers/README.md#contacts).
- `/{locale}/account/contact/confirm#<token>` ([`contact.confirm.tsx`](../../../apps/web/src/routes/$locale/account/contact.confirm.tsx)) adds the contact of the link after a button press; `/{locale}/a#<token>` is its short address. The page names the account the contact goes to and asks once more before it joins two accounts. It refuses a link that another account asked for. Without a session it explains what to do and can sign in with the link instead. Both confirm pages read the token with [`use-link-token.ts`](../../../apps/web/src/account/use-link-token.ts).
- The header link ("Sign in" or "Account") is fetched on the client after hydration (`useCustomerQuery`), so catalog pages stay cacheable, like the cart badge.
- Checkout prefills the initial form state (name, phone, email) from the profile and orders the cart of the account.
- Account pages are `noindex`; the server functions answer `Cache-Control: private, no-store`. Texts in `en` and `uk`.

## SEO

[`seo/seo.ts`](../../../apps/web/src/seo/seo.ts):

- `seoHead`: title, description (excerpt up to 160 characters), canonical URL without search params, `hreflang` alternates for every locale plus `x-default` (the network default locale), and `og:title`, `og:description`, `og:image`, `og:url`, `og:type`, `og:locale`.
- Pages with `q`, `options`, `cursor` or `store` get `noindex,follow`.
- `buildSitemap`: one `<url>` per page per locale with `xhtml:link` alternates and `lastmod` for products. Pages: home, `/products`, every taxon, every visible product.
- **Structured data** (STF-12, [`seo/structured-data.ts`](../../../apps/web/src/seo/structured-data.ts)): pure builders of schema.org objects, passed to `seoHead` as `structured`; the router writes them into the `<head>` as JSON-LD and escapes `<`, `>` and `&`. New markup goes the same way, never as a hand-made `<script>`, and says only what the page shows.
  - Product page: `Product` with an `Offer` for one variant, `ProductGroup` with an offer per variant for several. A variant's address is `?variant=<id>`; the canonical one stays without it. Option types with the slugs `color`, `colour` and `size` become `variesBy` and a property of the variant, any other one an `additionalProperty`. Photos: the variant's own, else those of the whole product, never of another variant.
  - `availability` follows the buy card: in stock when some store can sell the variant. The loader reads it (`getVariantsInStock` over `GET /availability`) next to the similar products; when it cannot be read, the property is left out. It is part of the HTML, so a cached page gives it as old as its price; the visitor still sees the stock read after hydration.
  - Listings and the product page: `BreadcrumbList` from the steps of the visible breadcrumbs (`categorySteps`), the page itself last. A product page adds the product, which its visible trail leaves out.
  - `/stores`: a `Florist` per store with address, coordinates, phone and hours; the country comes from the network settings. The address of a location is one line, so it goes whole into `streetAddress`.
- Canonical, `hreflang`, sitemap, structured data and `robots.txt` use [`SITE_URL`](../platform/configuration.md#variables).
- Pages under `/{locale}/` do not read the cookie or `Accept-Language`, so their HTML can be cached by URL; only `/` varies.

## Errors and API outages

STF-04. Code: [`lib/api.server.ts`](../../../apps/web/src/lib/api.server.ts), [`start.ts`](../../../apps/web/src/start.ts), [`components/error-page.tsx`](../../../apps/web/src/components/error-page.tsx).

- **Detection.** Every web-server call goes through `apiClient()`, never `createApiClient` directly. A network failure, a GET/HEAD whose answer (body included) takes longer than 10 s (`API_READ_TIMEOUT_MS`), or a `502`, `503` or `504` to a GET/HEAD throws `ApiUnavailableError`. Writes are never aborted, and a write that gets a `502`/`503`/`504` is returned to the caller as it is: the API may have done the work (an order placed behind a proxy timeout). A request the caller aborted rethrows the caller's error. An API `500` stays a normal error, so the page status is `500`. A `429` (the visitor went over a [rate limit](../platform/rate-limits.md)) to a GET/HEAD throws `ApiRateLimitedError` with the API's `Retry-After`; a write gets it back as it is, and `apiFailure(path, status)` turns an unhandled `429` into the same error (the sign-in link form shows its own message instead).
- **Status.** A global function middleware (`start.ts`) turns an `ApiUnavailableError` that leaves a server function into `503` with `Retry-After: 30`, and an `ApiRateLimitedError` into `429` with the API's `Retry-After` (30 s when unknown); the page is the same. During SSR this overrides the router's `500`. The status is set there and not where the API call fails, so a failure that a caller handles keeps its own status (the `/` redirect stays `302`).
- **Page.** `ErrorPage` is the router's `defaultErrorComponent`: "temporarily unavailable" and a "Try again" button (`router.invalidate()`). It renders under the header when the `/$locale` layout loaded, and alone when the layout's loader failed. The error message shows only in development.
- **Text and language.** The text is the `errorPage` namespace of `messages/*.json`, bundled into the client as that namespace only (Vite glob `import: 'errorPage'`). The locale is the URL segment when a catalog exists, else `en`; `<html lang>` follows it.
- **`/`** falls back to `DEFAULT_LOCALE` when the network default language cannot be read.
- **`/sitemap.xml`** answers `503` with `Retry-After` when the API is unavailable.

## Decisions

- **Availability filter is a pull** (STF-02): the allow-list is one query on the store's `location_stocks` rows plus kit recipes, per request. A projection fed by `inventory.stock_changed` would need every stock writer and every recipe change to emit it and would be eventually consistent.
- **Composition module, not `forwardRef`**: the controller sits in `storefront/` like the cart composes its modules.
- **`400` for an unknown store** in the API; the web drops stale ids itself.

## Limits and not done yet

- API outages: no automatic retry (the visitor presses "Try again"), no serving of cached pages during an outage, and one text for "unavailable" and for bugs. When the web server itself is down, Caddy shows a static page ([Deployment](../platform/deployment.md#network)).
- The sitemap is not split above 50 000 URLs (the `volume` seed has about 650 products) and is built on every request, without caching.
- `q` is an `ilike '%…%'` scan over product names, without an index: fine for a few thousand products. Requests with `q` are limited to 120 per minute per address, which is 60 searches (`search` group, besides `read`: 600 per minute; [Rate limits](../platform/rate-limits.md)).
- `og:locale` is the bare locale (`uk`), not `language_TERRITORY`.
- The availability allow-list is computed per request from `location_stocks` (pull, no projection). It becomes worth a projection fed by an `inventory.stock_changed` event when one store holds tens of thousands of in-stock variants.
- The remembered store is of the browser, not of the account, and the cart does not take it over; no geolocation or nearest store.
- No availability on listing cards, no sorting by availability.
- "{count} left" has no plural forms in the `en` and `uk` catalogs.
- No geocoding or address search, at checkout or in the address book.
- Add to cart can lose an increment on two quick clicks (no atomic increment endpoint).
- The `409` mapping depends on the API's message text (only `CART_CHANGED` has a code), so a reworded message degrades to `unknown`.
- The lowest price is computed per product on every request of a list by price, without an index or a stored column: fine for a few thousand products.
- Sorting by popularity; a manual order of products in a taxon and its admin screen.
- Responsive images, a resizer or CDN; `Cache-Control` and CDN setup.
- Per-locale slugs and redirects from old slugs.
- Hiding empty categories; SEO texts of categories.
- Page content from the admin (home page, promo pages): the texts and the order of the sections are in code.
