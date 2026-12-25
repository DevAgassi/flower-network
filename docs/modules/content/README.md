---
title: Content
module: content
kind: overview
audience: [developer]
---

# Content

Pages that staff write themselves, made of blocks: `/uk/flower-guide`. A page is prepared as a draft, published now or at a chosen time, and read by visitors without a release of the storefront.

Roadmap: CNT-01 ([#267](https://github.com/DevAgassi/flower-network/issues/267)), the editor CNT-02 ([#268](https://github.com/DevAgassi/flower-network/issues/268)), information pages CNT-03 ([#269](https://github.com/DevAgassi/flower-network/issues/269)) in [ROADMAP.md](../../../ROADMAP.md) · Guide for staff: [pages of the site](guides/pages.md) · Decision: [ADR-19](../../decisions/ADR-019-content-page-languages.md)

Code: [`apps/api/src/content/`](../../../apps/api/src/content/), the public controller [`storefront-content.controller.ts`](../../../apps/api/src/storefront/storefront-content.controller.ts), the page in [`apps/web/src/content/`](../../../apps/web/src/content/) and [`$page.tsx`](../../../apps/web/src/routes/$locale/$page.tsx) · Tests: [`content-blocks.spec.ts`](../../../apps/api/src/content/content-blocks.spec.ts), [`content-pages.e2e-spec.ts`](../../../apps/api/test/content-pages.e2e-spec.ts), [`markdown.server.spec.ts`](../../../apps/web/src/content/markdown.server.spec.ts), [`page-sections.server.spec.ts`](../../../apps/web/src/content/page-sections.server.spec.ts)

## Draft and revisions

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> published: publish now
    draft --> scheduled: publish at a time
    scheduled --> published: the time comes
    scheduled --> draft: cancel the schedule
    published --> draft: unpublish
```

| Table               | What it holds                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content_pages`     | address (`slug`), the one draft (`jsonb`), `draft_version`                                                                                                                                  |
| `content_revisions` | copies of the draft made at publishing: `number`, `content`, `publish_at`, `withdrawn_at`, who. The content of a revision never changes                                                     |
| `content_media`     | photos uploaded to a page; the objects are in S3 under `media/content/<page>/`, processed like [product photos](../catalog/media.md#processing), at most 100 a page. Texts are in the block |

- **What visitors see** is the revision with the highest number that is not withdrawn and whose `publish_at` has come ([`live-pages.service.ts`](../../../apps/api/src/content/live-pages.service.ts)). A schedule is a condition of this read: no job runs, so none can be late or run twice.
- **A page can be live and have a newer revision waiting.** At most one waits: publishing withdraws it, because it is older than the new one and would replace it later.
- **Publishing the same draft twice makes one revision**, so a repeated request is harmless.
- **Unpublishing** withdraws every revision; the draft stays.
- **Two people at once.** A write of the draft and a publish name the `version` they were made from; an older one gets `409 draft_changed`. Every write takes the lock of the page row first.

## Address

One segment after the language: lowercase letters, digits and hyphens. It is not a name of a storefront page (`cart`, `products`, `preview`; the list is [`storefront-pages.ts`](../../../apps/api/src/storefront/storefront-pages.ts)), nor `blog` or `news`, which are kept for CNT-04 and CNT-06. A category always has at least two segments, so the two never meet.

The address can change until visitors could open the page, then it is permanent (`409 slug_locked`): links to it must keep working. A schedule cancelled in time does not lock it.

## Blocks

Each block is a [section of the storefront](../storefront/design.md#sections). The schemas are in [`content-blocks.ts`](../../../apps/api/src/content/content-blocks.ts).

| Type        | Section          | Needed to publish                                                                      |
| ----------- | ---------------- | -------------------------------------------------------------------------------------- |
| `text`      | `RichText`       | the text; the heading is optional                                                      |
| `photo`     | `Photo`          | the photo                                                                              |
| `banner`    | `Banner`         | the title; a link needs both its text and its address                                  |
| `cards`     | `PhotoCards`     | the title, every card with a name and an address                                       |
| `questions` | `Questions`      | the title, every question with an answer                                               |
| `facts`     | `Facts`          | one or two tables, every row with a name and a value                                   |
| `steps`     | `BouquetLife`    | the title, every step with a title and a text                                          |
| `products`  | `ProductRow`     | the title and a category that exists; shows newest first                               |
| `stores`    | `StoreList`      | the title; shows the active stores                                                     |
| `delivery`  | `DeliveryPrices` | the title; shows the [delivery zones](../fulfillment/delivery-zones.md) of every store |

- **A draft may be unfinished.** Saving checks types and limits. Publishing also checks every language for empty places and answers `409 page_not_ready` with `problems`: the language, the block and the path of each field.
- **Limits:** 40 blocks, 30 items in a block, 90 000 bytes for one version (the API reads request bodies up to 100 kB).
- **Photos** belong to one page, and a block can name only those (`400 unknown_media`). One that the draft or any revision names cannot be deleted (`409 media_in_use`).
- **Links** are pages of the site without the language (`/products?sort=price_asc`), or `https:`, `http:`, `mailto:` and `tel:` addresses. The storefront adds the visitor's language, and replaces one that was copied with the address.

### Changing a block

Revisions keep their blocks forever, so the shape only grows. A new field is optional, or has a default for the revisions that lack it. A type is never renamed. The storefront skips a type it does not know, so the API can be deployed first.

## Information pages

Delivery and payment, returns, contacts (CNT-03) are ordinary pages. Two things make them quick to write and hard to get wrong.

**Templates.** `POST /content/pages` with `template` (`delivery`, `returns`, `contacts`) starts the draft from a text in every language it has ([`page-templates.ts`](../../../apps/api/src/content/page-templates.ts)). The default version is in the main language of the network, or in English when the template lacks it. What only the network knows, a term above all, is an example in `[[ ]]`. While any text of a version has `[[`, publishing answers `409 page_not_ready` with the problem `placeholder`, so an example never reaches visitors unread. Prices, addresses and hours are not in the text: the blocks `delivery` and `stores` show them from the settings, always current.

**Footer.** `footerPosition` (1–99, or null) puts a page among the links of the footer. It is a column of the page, not a part of the draft: it works at once, and a link is shown only while the page is live. `GET /storefront/footer` gives the links by position, then by address, at most 20, each with the title of the live version. The layout of the storefront loads them; if that fails, pages open without them.

## Languages

Every language has a whole version of its own, not translated fields ([ADR-19](../../decisions/ADR-019-content-page-languages.md)). All versions are saved separately and published together. For a language without a version the API returns the default one with `locale: null`; `locales` lists the ones that exist.

## API

Staff routes need [`content:manage`](../identity/roles.md#permission-matrix) (owner and admin).

| Request                                      | What it does                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /content/pages`                         | cursor page of all pages with their `status`: `draft`, `scheduled`, `published`                |
| `POST /content/pages`                        | create with an address and a title, empty or from a `template`                                 |
| `GET /content/pages/{id}`                    | the draft, the photos, the live and the waiting revision; `changed` when the draft is not live |
| `PATCH /content/pages/{id}`                  | change the address or `footerPosition`                                                         |
| `DELETE /content/pages/{id}`                 | delete with photos and history; `409 page_is_public` while published or scheduled              |
| `PUT /content/pages/{id}/draft`              | save the default version                                                                       |
| `PUT /content/pages/{id}/draft/{locale}`     | save the version of a language                                                                 |
| `DELETE /content/pages/{id}/draft/{locale}`  | delete the version of a language                                                               |
| `POST /content/pages/{id}/publish`           | publish now, or at `publishAt` (in the future, at most a year ahead)                           |
| `POST /content/pages/{id}/unpublish`         | take the page down, with the waiting revision                                                  |
| `DELETE /content/pages/{id}/schedule`        | cancel the waiting revision only                                                               |
| `POST /content/pages/{id}/media`             | upload a photo (`file`, JPEG, PNG or WebP)                                                     |
| `DELETE /content/pages/{id}/media/{mediaId}` | delete a photo that nothing shows                                                              |
| `POST /content/pages/{id}/preview`           | a link that shows the draft in a language for 24 hours; `409 storefront_url_missing`           |
| `GET /storefront/preview`                    | public: the draft of the link whose token is in `X-Preview-Token`                              |
| `GET /storefront/pages/{slug}`               | public: a live page in a language, photos as addresses                                         |
| `GET /storefront/pages`                      | public: all live pages for the sitemap                                                         |
| `GET /storefront/footer`                     | public: the pages linked in the footer                                                         |

Deleted photos leave S3 through the outbox (`content.media.deleted`).

## Preview

A preview link is `/uk/preview/<token>` on the storefront. The token is random, 256 bits; Redis keeps only its hash, with the page and the language, for 24 hours ([`page-previews.service.ts`](../../../apps/api/src/content/page-previews.service.ts)). The link needs no account, so it can be sent to anyone, and shows the draft as it is when opened. The storefront passes the token to the API in a header: addresses of API requests are logged, headers are not. The page is `noindex` and its answer is never cached.

## Editor

Admin, `/pages` (`content:manage`): routes [`pages*`](../../../apps/admin/src/routes/_app/_authed/), components in [`components/content/`](../../../apps/admin/src/components/content/), pure state with tests in [`content/`](../../../apps/admin/src/content/), [`server/content.functions.ts`](../../../apps/admin/src/server/content.functions.ts).

- **The text of the person is never lost silently.** The draft is loaded once and not refreshed in the background. A failed save, an ended session or someone else's save leaves the text on the screen; leaving the page with unsaved changes asks first.
- **Saving sends only the changed languages**, one after another, each with the version the previous answer gave. Preview and publishing save first.
- **After a call that does not name a version** (unpublish, cancel, a new address) the editor keeps its own draft version, so a draft saved meanwhile by someone else is refused at the next save, not overwritten ([`editor.ts`](../../../apps/admin/src/content/editor.ts)).
- A new block type needs: its fields in `block-fields.tsx`, an empty one in `newBlock`, and messages `content.types` and `content.typeHints`.

## On the storefront

- [`content.functions.ts`](../../../apps/web/src/content/content.functions.ts) reads the page, the products of its rows and the delivery prices on the web server and returns ready props of the sections. A block with nothing to show (an empty category, no zones, a failed request) disappears; the page never fails because of it.
- **Markdown** is parsed on the server ([`markdown.server.ts`](../../../apps/web/src/content/markdown.server.ts)) into a small tree that `RichText` draws. The visitor downloads no parser, and no HTML is ever inserted: HTML and code stay text as typed, a link to anything but the allowed addresses becomes its text. Headings are moved under the heading above them, whatever level they start at.
- **Search engines:** title, description, first photo, breadcrumbs. For a language without a version `canonical` points to the default one, and `hreflang` and the sitemap leave that language out ([SEO](../storefront/README.md#seo)).

## Seed and checks

The [seed](../platform/seed-data.md) writes seven pages: `flower-guide` (most kinds of block, an English version in `demo`), `wrapping` (default language only), `winter-flowers` (scheduled 30 days ahead), `wedding-flowers` (an unfinished draft), and `delivery`, `returns`, `contacts` from the templates, linked in the footer. `db:verify` has [two rules](../platform/seed-invariants.md): `content_waiting_revision_is_last` and `content_photos_exist`.
