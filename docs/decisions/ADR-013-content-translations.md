---
title: 'ADR-13: Content translations in separate tables'
module: architecture
kind: reference
audience: [developer]
---

# ADR-13: Content translations in separate tables

- **Status:** accepted
- **Date:** 2026-11-30
- **Feature:** PLT-16 ([#113](https://github.com/DevAgassi/flower-network/issues/113), [PR #157](https://github.com/DevAgassi/flower-network/pull/157))

## Context

Catalog and location content must exist in several languages. Two options: separate translation tables per entity (`product_translations` and so on) or a `jsonb` column with languages. The application supports several languages; the translations themselves are added by the project that uses it.

## Decision

1. A separate translation table per entity (7 tables), each in the schema of its own module.
2. The base columns hold the default content, with no language label. A missing translation falls back per field (`coalesce(translation, base)`, one level).
3. Writes go through the resource's existing `PATCH` (`translations`).
4. Departure from the issue text: in tables with one translatable field that field is `NOT NULL`, and the rules "no row with all fields null" and "no empty name" are CHECK constraints (plus the `db:verify` invariant `translations_not_empty`).

## Consequences

Content queries join one table per language; the fallback keeps reads simple. Details: [Localization](../modules/platform/localization.md#content-translations).
