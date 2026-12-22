---
title: 'ADR-16: Customer sign-in by phone'
module: architecture
kind: reference
audience: [developer]
---

# ADR-16: Customer sign-in by phone

- **Status:** accepted
- **Date:** 2026-12-22
- **Feature:** IAM-05 ([#183](https://github.com/DevAgassi/flower-network/issues/183))

## Context

[ADR-3](ADR-003-guest-orders-and-customer-accounts.md) made sign-in a one-time link by email and left the phone for later. Every online order has a phone and many have no email, so those customers could not see their orders in an account. [ADR-15](ADR-015-phone-messages.md) added the channels. Unlike an email, each message costs money, and fraudsters earn on messages to expensive numbers (SMS pumping).

## Decision

1. A one-time link, as by email, not a code. A code can be guessed, so it needs an attempt limit, and with that limit a stranger can lock the owner out.
2. The verified number is its own column, `customers.verified_phone`. The phone in the profile is typed and unverified: it never finds an account or an order.
3. An account has the login it was created with, an email or a phone.
4. A guest order without an email shows up by the verified phone; its messages go to that phone anyway. An order with an email belongs to the mailbox and never shows up by phone, so a mistyped number does not show it to a stranger.
5. Only mobile numbers of the network's country.
6. Three limits besides the captcha: per number, per client address and per hour for the whole network. The last one caps the cost when everything else fails.
7. The last link a limit allows lives until the window ends, so using up someone's limit does not lock them out.

## Consequences

- The link signs in the browser that opens it: it does not sign in a computer when it arrives on a phone.
- One person can have two accounts, one by email and one by phone. Joining them needs a confirmation of both contacts and is not built.
- A customer who left an email with a guest order and later signs in by phone does not see that order; signing in by the email shows it.
- A number that the operator gives to someone else opens the account of its previous owner, as with every phone login.
- An attacker who gets past the captcha can use up the hourly limit and pause phone sign-in. Email sign-in goes on.

Details: [Customers](../modules/customers/README.md#sign-in-flow). Point 3 is extended by [ADR-17](ADR-017-second-contact.md): an account can get the second contact, and two accounts can be joined.
