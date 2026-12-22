---
title: Customers journal
module: customers
kind: journal
audience: [developer]
---

# Customers journal

Problems we hit in the customers module and how we solved them. Newest first; format: [docs/README.md](../../README.md#journal-entries).

### Deleting an account deadlocked with a payment of its order

- **When:** 2026-12-22 · IAM-09 (#236)
- **Symptom:** review found that joining two accounts can deadlock with a payment of an order; a test then showed the same for deleting an account, which had worked this way since IAM-03.
- **Cause:** a payment locks the order and never mentions the customer. But when one transaction updates the same row a second time, PostgreSQL checks its foreign keys again, even if they did not change, and takes `FOR KEY SHARE` on the customer. The deletion held the customer and waited for the order.
- **Fix:** `CustomerLocks` locks the orders first, then the customer, then the orders again with `NOWAIT` and a retry.
- **Lesson:** a foreign key is a hidden lock on the parent row, on insert and on a second update. Before locking a parent `FOR UPDATE`, list everything that updates its children, and test the pair with two real transactions.

### A link that proves a contact does not prove who asked for it

- **When:** 2026-12-22 · IAM-09 (#236)
- **Symptom:** review found an account takeover: an attacker asks for a link to their own mailbox and sends it to a signed-in customer; one press of the button adds the attacker's email to the customer's account.
- **Cause:** the request had two valid proofs, the session and the link, but nothing tied one to the other.
- **Fix:** a contact link is asked for with the session, stores the account in `addTo` and is refused for any other account (`403 link_of_other_account`).
- **Lesson:** a one-time link that changes an account must store the account that asked for it, like `state` in OAuth.

### Per-email code limits let a stranger lock an owner out

- **When:** 2026-12-04 · IAM-03 (#67)
- **Symptom:** review found that the sign-in code limits (3 requests and 5 wrong guesses per email) let anyone who knows an email keep its owner from signing in.
- **Cause:** a short code can be guessed, so it needs a per-email attempt cap, and a cap that anyone can exhaust is a lockout switch.
- **Fix:** sign-in by a one-time link with a 256-bit token ([`customer-links.ts`](../../../apps/api/src/customers/customer-links.ts)). No attempt cap; earlier links stay valid and live at least as long as the sending window, so the mailbox always holds a valid link when the send limit answers `429`. The per-IP limit was dropped later (shared addresses would block others).
- **Lesson:** a sign-in secret must be unguessable, so that no lockout-capable cap is needed.
