---
title: Customers journal
module: customers
kind: journal
audience: [developer]
---

# Customers journal

Problems we hit in the customers module and how we solved them. Newest first; format: [docs/README.md](../../README.md#journal-entries).

### Per-email code limits let a stranger lock an owner out

- **When:** 2026-12-04 · IAM-03 (#67)
- **Symptom:** review found that the sign-in code limits (3 requests and 5 wrong guesses per email) let anyone who knows an email keep its owner from signing in.
- **Cause:** a short code can be guessed, so it needs a per-email attempt cap, and a cap that anyone can exhaust is a lockout switch.
- **Fix:** sign-in by a one-time link with a 256-bit token ([`customer-links.ts`](../../../apps/api/src/customers/customer-links.ts)). No attempt cap; earlier links stay valid and live at least as long as the sending window, so the mailbox always holds a valid link when the send limit answers `429`. The per-IP limit was dropped later (shared addresses would block others).
- **Lesson:** a sign-in secret must be unguessable, so that no lockout-capable cap is needed.
