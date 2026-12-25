---
title: 'ADR-19: A content page has a whole version per language'
module: architecture
kind: reference
audience: [developer]
---

# ADR-19: A content page has a whole version per language

- **Status:** accepted
- **Date:** 2026-12-25
- **Feature:** CNT-01 ([#267](https://github.com/DevAgassi/flower-network/issues/267))

## Context

[ADR-13](ADR-013-content-translations.md) keeps translations in one table per entity and falls back field by field. That suits a product: an untranslated description next to a translated name is still useful. A content page is a list of blocks. Its texts in two languages can differ in length, order and photos, and a page with half of its paragraphs in another language reads as broken.

## Decision

1. For content pages only, a language has a **whole version** of its own: title, search texts and blocks. Nothing is mixed. ADR-13 stays the rule for every other module.
2. All versions of a page are one `jsonb` document with a `base` and `translations` by language, in the draft and in every revision. They are published together, so the languages of one page never show different editions.
3. A language without a version shows the default one. The API says so (`locale: null`), the storefront tells the visitor, marks the text with its real `lang`, and points `canonical` to the default language. `hreflang` and the sitemap list only the versions that exist.
4. Blocks are data of the types the storefront can draw, never HTML. Photos and categories are ids, so an address can change without touching the texts.

## Consequences

- Changing a paragraph means changing it in every version by hand. The editor (CNT-02) can offer a copy of the default version to start from.
- PostgreSQL does not check references inside the document. The service checks them when it writes, and `db:verify` checks the photos.
- The shape of a block lives as long as the revisions that hold it: it only grows, see [Changing a block](../modules/content/README.md#changing-a-block).
- A search over the texts would need its own index.

Details: [Content](../modules/content/README.md).
