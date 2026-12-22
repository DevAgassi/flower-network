---
title: 'ADR-17: Second contact and joining accounts'
module: architecture
kind: reference
audience: [developer]
---

# ADR-17: Second contact and joining accounts

- **Status:** accepted
- **Date:** 2026-12-22
- **Feature:** IAM-09 ([#236](https://github.com/DevAgassi/flower-network/issues/236))

## Context

[ADR-16](ADR-016-phone-sign-in.md) gave an account the one contact it was created with, so a person who signs in by email once and by phone another time has two accounts. Adding a contact is a security decision: whoever attaches their own contact to an account owns it from then on. Phone numbers also change hands, because operators give old ones to new customers.

This record extends point 3 of ADR-16 ("an account has the login it was created with"). The rest of ADR-16 stays in force.

## Decision

1. An account can have both contacts. The second one is added by one request with two proofs: a session signed in within the last 30 minutes and a link that **this account asked for**, from such a session. Any other link is refused. Otherwise an attacker sends a link to their own mailbox, talks the owner of an account into opening it, and from then on signs in to that account.
2. The link counts in the same limits as the sign-in links and can also sign in to the account of its own contact. A separate counter would let a stranger use up the links of a number and keep its owner from signing in.
3. When the new contact has an account, the customer is asked first. Then the signed-in account stays, everything of the other one moves into it, and the other one is deleted.
4. Two accounts are joined only when each has one contact. So an account with an email can never be taken by someone who controls only its phone.
5. Only a recent sign-in by the email can remove a contact, either of them, or delete an account that has both. A mailbox does not pass to a stranger the way a phone number does.
6. Changes are reported to the mailbox only. A message to a phone costs money and would go around the limits of the phone links.

## Consequences

- A link that arrives on a phone adds nothing when the customer is signed in only on a computer. The page explains it and offers to sign in with the link.
- A customer who lost the mailbox keeps signing in by phone but cannot remove or change the email or delete the account.
- A customer who has only a phone and loses the number loses the account, as before. Adding an email protects from that.
- A join cannot be undone.
- An account whose phone passed to a stranger can still be opened by them until the owner removes the number, as with every phone login.

Details: [Customers](../modules/customers/README.md#contacts).
