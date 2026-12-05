---
title: POS journal
module: pos
kind: journal
audience: [developer]
---

# POS journal

Problems we hit in the POS module and how we solved them. Newest first; format: [docs/README.md](../../README.md#journal-entries).

### Test cleanup failed on kit rows

- **When:** 2026-12-05 · POS-01 (#68)
- **Symptom:** the e2e cleanup of [`pos.e2e-spec.ts`](../../../apps/api/test/pos.e2e-spec.ts) failed with a foreign key error when deleting `product_variants`.
- **Cause:** the spec creates a kit (bouquet), and `variant_components` rows reference variants on both sides (the kit and its component).
- **Fix:** delete the `variant_components` rows of both sides before the variants.
- **Lesson:** an e2e spec that creates kits deletes `variant_components` (kit side and component side) before `product_variants`.

### A test guessed a SKU the catalog had changed

- **When:** 2026-12-05 · POS-01 (#68)
- **Symptom:** a search or lookup by the SKU a test had sent found nothing.
- **Cause:** the catalog uppercases SKUs on write, so the stored SKU differs from the one in the request.
- **Fix:** the tests read the SKU from the API response.
- **Lesson:** never assume the SKU you sent is the one stored; read it back from the response.
