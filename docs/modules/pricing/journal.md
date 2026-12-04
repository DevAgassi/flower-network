---
title: Pricing journal
module: pricing
kind: journal
audience: [developer]
---

# Pricing journal

Problems we hit, why they happened and how we solved them. Newest first. Entries are not rewritten when the code changes later.

### Promotion counts were always 0

- **When:** 2026-12-04 · PRI-02 (#84)
- **Symptom:** `usageCount` and `codeCount` in `GET /promotions/{id}` were always 0.
- **Cause:** a drizzle single-table select renders `${table.column}` without the table name, so inside a correlated subquery the outer `id` bound to the inner table's `id`.
- **Fix:** the outer column is qualified explicitly with `sql.raw('"promotions"."id"')` in [`promotions-admin.service.ts`](../../../apps/api/src/pricing/promotions-admin.service.ts).
- **Lesson:** in correlated subqueries of single-table selects, always qualify the outer column explicitly.
