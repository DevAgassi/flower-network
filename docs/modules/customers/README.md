---
title: Customers
module: customers
kind: reference
audience: [developer]
---

# Customers

The optional storefront account (ADR-3). A customer can still order as a guest with a phone number; an account adds one place to see their orders, saved delivery addresses and recipients, and a prefilled checkout. Sign-in is passwordless: a one-time link sent by email, or to a phone by SMS or Viber. A customer is never a staff user (those are `users`, see [Identity](../identity/README.md)).

Roadmap: IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67)), IAM-06 ([#184](https://github.com/DevAgassi/flower-network/issues/184), address book), IAM-07 ([#185](https://github.com/DevAgassi/flower-network/issues/185), the [cart of the account](../cart/cart.md#account-cart)), IAM-04 ([#181](https://github.com/DevAgassi/flower-network/issues/181), [captcha](#captcha)), IAM-05 ([#183](https://github.com/DevAgassi/flower-network/issues/183), sign-in by phone), IAM-09 ([#236](https://github.com/DevAgassi/flower-network/issues/236), [second contact and joining](#contacts)) in [ROADMAP.md](../../../ROADMAP.md) · Decisions: [ADR-3](../../decisions/ADR-003-guest-orders-and-customer-accounts.md), [ADR-16](../../decisions/ADR-016-phone-sign-in.md), [ADR-17](../../decisions/ADR-017-second-contact.md)

## Pieces

| Piece                                            | Code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Table `customers`                                | [`customers.schema.ts`](../../../apps/api/src/customers/customers.schema.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Sign-in links (Redis)                            | [`customer-links.ts`](../../../apps/api/src/customers/customer-links.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Captcha (IAM-04)                                 | [`captcha/`](../../../apps/api/src/captcha/)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Limits (Redis)                                   | [`customer-auth-limiter.ts`](../../../apps/api/src/customers/customer-auth-limiter.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Sessions (Redis)                                 | [`customer-session.store.ts`](../../../apps/api/src/customers/customer-session.store.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Sign-in flow                                     | [`customer-auth.service.ts`](../../../apps/api/src/customers/customer-auth.service.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Guards, `@CustomerAuth()`, `@OptionalCustomer()` | [`customer.guard.ts`](../../../apps/api/src/customers/customer.guard.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Profile, deletion                                | [`customers.service.ts`](../../../apps/api/src/customers/customers.service.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Endpoints                                        | [`customer-auth.controller.ts`](../../../apps/api/src/customers/customer-auth.controller.ts), [`customers.controller.ts`](../../../apps/api/src/customers/customers.controller.ts)                                                                                                                                                                                                                                                                                                                                                   |
| Staff read (IAM-08)                              | [`customers-staff.controller.ts`](../../../apps/api/src/customers/customers-staff.controller.ts), [`customer-search.ts`](../../../apps/api/src/customers/customer-search.ts)                                                                                                                                                                                                                                                                                                                                                         |
| Address book (IAM-06)                            | [`address-book.service.ts`](../../../apps/api/src/customers/address-book.service.ts), [`address-book.controller.ts`](../../../apps/api/src/customers/address-book.controller.ts), [`address-book.contract.ts`](../../../apps/api/src/customers/address-book.contract.ts), [`address-book-match.ts`](../../../apps/api/src/customers/address-book-match.ts)                                                                                                                                                                           |
| Contacts, joining (IAM-09)                       | [`customer-contacts.service.ts`](../../../apps/api/src/customers/customer-contacts.service.ts), [`customer-contacts.controller.ts`](../../../apps/api/src/customers/customer-contacts.controller.ts), [`customer-contacts.contract.ts`](../../../apps/api/src/customers/customer-contacts.contract.ts), [`recent-sign-in.ts`](../../../apps/api/src/customers/recent-sign-in.ts), [`customer-locks.ts`](../../../apps/api/src/customers/customer-locks.ts), [`customer-parts.ts`](../../../apps/api/src/customers/customer-parts.ts) |
| Contracts                                        | [`customers.contract.ts`](../../../apps/api/src/customers/customers.contract.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Tests: unit specs next to the code, [`address-book.e2e-spec.ts`](../../../apps/api/test/address-book.e2e-spec.ts) and [`customers.e2e-spec.ts`](../../../apps/api/test/customers.e2e-spec.ts), [`phone-sign-in.e2e-spec.ts`](../../../apps/api/test/phone-sign-in.e2e-spec.ts), [`customer-contacts.e2e-spec.ts`](../../../apps/api/test/customer-contacts.e2e-spec.ts), [`captcha.e2e-spec.ts`](../../../apps/api/test/captcha.e2e-spec.ts) (need PostgreSQL and Redis; the unit specs use a fake Redis, [`fake-redis.ts`](../../../apps/api/test/fake-redis.ts)).

## Model

Table `customers`: `id` (UUIDv7), `email?` (unique, `varchar(254)`, stored lowercased, CHECK `customers_email_lowercase`), `verified_phone?` (unique, E.164, CHECK `customers_verified_phone_e164`), `name?` (≤ 200), `phone?` (≤ 32), `locale?` (≤ 35, one of `LOCALES`), `last_login_at?`, `created_at`, `updated_at`.

`email` and `verified_phone` are the logins. An account starts with one and can get the [second](#contacts) (CHECK `customers_has_login`: at least one). The link verifies it, so the first successful sign-in creates the row and later ones reuse it (`INSERT … ON CONFLICT … DO UPDATE`, which sets `last_login_at`). Sign-up and sign-in are one flow.

`phone` is something else: the contact phone, as the customer typed it. Nobody verified it, so it never finds an account or an order. A new phone account starts with its number there, so checkout is prefilled; editing it does not change the login.

## Sign-in flow

1. `POST /customer-auth/link { email, locale?, returnTo?, purpose?, captchaToken? }` or `POST /customer-auth/phone-link { phone, … }` answers `202` whether or not the account exists, `409` when no enabled [channel](../notifications/README.md#channels) reaches that method. The email is lowercased; the [phone](#phone) becomes E.164; `locale` must be one of `LOCALES` (else `400`), default: network language (settings, then `DEFAULT_LOCALE`). `returnTo` is optional: a same-site relative path (≤ 2000 characters, one leading `/`, no `//`, no backslash, no control characters), else `400`.
2. The service checks the [captcha](#captcha) (`403`), counts the request in the [limit](#limits), makes a token, stores it in Redis and, in one database transaction, queues the message (`Notifications.enqueue`, template `customer.sign_in_link`, variables `url` and `minutes`). The link is `STOREFRONT_URL/<locale>/account/sign-in/confirm#<token>`; in a phone message `STOREFRONT_URL/<locale>/s#<token>`, which redirects there. The token is stored **before the commit**: a message is never delivered without a stored link. `purpose: 'contact'` asks for a link that adds the contact to the signed-in account: it needs the session and has another text and page ([Contacts](#contacts)).
3. The confirm page reads the token from the fragment and, when the visitor presses the button, calls `POST /customer-auth/verify { token }`. On success it creates or finds the customer and a session and answers `201 { token, expiresAt, customer, returnTo? }`. After creating the session it checks that the account still has the contact; if it was removed or joined meanwhile, the session ends and the sign-in runs again. A malformed token (not 43 base64url characters) is `400`; an unknown, used or expired link is `401 Invalid or expired link`.

### Links

- Token: 32 random bytes, base64url. Redis key `customer-link:<sha256(token)>` holds JSON `{ email | phone, returnTo?, addTo? }` (`addTo`: the account that asked for a contact link) with a TTL of 15 minutes (`LINK_TTL_SECONDS`); the last link of a [limit](#limits) lives longer. Neither the token nor the address is in a key name.
- Several links of one email or phone can be valid at once: a new request never revokes an earlier one.
- Verification takes the key with `GETDEL`, so a link works once, even under parallel requests.
- The token is in the URL **fragment**: browsers never send it to a server, so it stays out of access logs and `Referer`. Mail scanners that open the link do not sign anyone in: the confirm page signs in only when the visitor presses the button (a POST).
- The link sits in the `notifications` row variables until [retention](../notifications/README.md#retention) (180 days). That is harmless: the token is dead after one use, and after 15 minutes (24 hours at most, for the last link to a phone). It is never logged.

### Limits

Counted in Redis; a window starts with the first request. Over the limit the answer is `429`.

| Limit                            | Value                                                                            | Window     |
| -------------------------------- | -------------------------------------------------------------------------------- | ---------- |
| Links per email                  | 3                                                                                | 15 minutes |
| Links per phone number           | 5                                                                                | 24 hours   |
| Phone links of the whole network | [`PHONE_LINKS_PER_HOUR`](../platform/configuration.md#variables), 200 by default | 1 hour     |

**The last link a limit allows lives until its window ends** (at least 15 minutes). So whoever used up the limit, the owner of the mailbox or phone already holds a valid link and cannot be locked out.

The network limit is the fuse of the SMS budget: it holds even when the captcha service is down. It is counted before the limit of the number, so a number never loses a link that was not sent; a number that is already at its limit is refused first and costs the network nothing. Going over it logs one error per window. Meanwhile phone sign-in is paused and email sign-in works.

A blocked request counts too. There is no verification limit per email or phone (a 256-bit token cannot be guessed). Per address, the `link-send` group allows 20 emails per 15 minutes and `phone-link` 20 phone messages per hour (all public routes: [Rate limits](../platform/rate-limits.md)); they are generous because shared addresses (CGNAT) would let one visitor block others. `verify` and `logout` count only under the `write` group. The storefront's server functions send `X-Forwarded-For` on every API call ([`forwarded-for.ts`](../../../apps/web/src/lib/forwarded-for.ts)); the API honours it only through the proxies in [`TRUST_PROXY`](../platform/configuration.md#trust_proxy).

### Phone

IAM-05 ([#183](https://github.com/DevAgassi/flower-network/issues/183)). [`toDomesticMobileNumber`](../../../apps/api/src/notifications/phone-number.ts) accepts only a **mobile number of the network's country** (settings), else `400`. The reason is SMS pumping: a script asks for messages to expensive foreign numbers and shares the fee with their operator.

- The text (`customer.sign_in_link.sms`) and the short `/s` address keep an SMS within 2 parts; Cyrillic has 67 characters per part.
- It goes out at night too: the customer is waiting for it.
- The link signs in the browser that opens it. Asked for on a computer, it signs in the phone, not the computer.
- `apps/web` shows the choice only when `GET /customer-auth/options` lists both methods.

### Captcha

The limits stop one client. The captcha stops many addresses with a few requests each, which would send our mail to strangers and ruin the reputation of the sending domain, or spend the SMS budget. Code: [`captcha/`](../../../apps/api/src/captcha/).

- `CAPTCHA_PROVIDER` ([configuration](../platform/configuration.md#variables)) is `turnstile` (Cloudflare Turnstile) or `none`. A provider implements `CaptchaProvider`, so a second one is one class.
- `GET /customer-auth/options` answers `captcha: { provider, siteKey }`; `siteKey` is null with `none`. The storefront has no captcha settings of its own.
- With a provider, both link requests need the widget's `captchaToken`. Missing, wrong, expired (5 minutes) or already used: always the same `403`. A token that is not 1-2048 printable characters is `400`.
- The token is checked **after** the locale, because checking spends it, and **before** the limits of the email, the number and the network, so a script without a token cannot use up someone else's links.
- **When Turnstile gives no verdict the request goes through**: no answer in 5 seconds, a network error, a `5xx`, an answer that is not a verdict (for example an HTML page), `internal-error` or our key refused. The limits still hold, `captcha_checks_total{result="unavailable"}` counts it and an error is logged at most once a minute. Every other answer rejects the token, so a crafted token cannot look like an outage. A missing token is refused even during an outage.
- The visitor's address is not sent to siteverify. The visitor's browser does contact Cloudflare, but only on the sign-in page.

To turn it on: in the Cloudflare dashboard create a Turnstile widget (mode Managed) with the storefront's host name, then set `CAPTCHA_PROVIDER=turnstile`, `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` for the API and the worker (they share one environment check) and restart them. The site itself does not have to be on Cloudflare. If Turnstile is down for visitors, so that the widget gives them no token, `CAPTCHA_PROVIDER=none` and a restart open the form again. Locally use the [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) from `.env.example`.

## Sessions

- Token: 32 random bytes, base64url. Redis keeps only its SHA-256 in `customer-session:<sha256>` (hash `customerId`, `createdAt`, `signedInBy`: `email` or `phone`); `customer-sessions:<customerId>` is the set of a customer's sessions, so deleting the account ends them all.
- Idle timeout 30 days, extended by every request; absolute lifetime 90 days.
- **Recent sign-in:** for 30 minutes after `createdAt` a session counts as a fresh proof of its contact (`recentSignIn`). Requests do not extend it. Asking for a contact link, changing the [contacts](#contacts) and deleting an account with both contacts need it. The check runs again once the account is locked, because the request may have waited for the lock.
- A separate Redis namespace from staff sessions ([Sign-in and sessions](../identity/sessions.md)).
- Transport: header `X-Customer-Token`, never `Authorization`. The staff `AuthGuard` reads only `Authorization`, so a customer token is no staff session and a staff token is no customer token.

## API

Tags `customer-auth` and `customers`. Customer routes are `@Public()` for the staff guard and carry `@CustomerAuth()` (`CustomerGuard`, `401` without a valid token). In `openapi.json` they have no `security` entry but a required `X-Customer-Token` header, and they are in the public list of [`openapi.spec.ts`](../../../apps/api/src/openapi/openapi.spec.ts).

| Method   | Path                            | Access   | What                                                                                                                                                                  |
| -------- | ------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/customer-auth/options`        | public   | what the form offers: `{ methods: ['email', 'phone'], captcha: { provider, siteKey } }`                                                                               |
| `POST`   | `/customer-auth/link`           | public   | send a link by email → `202`; `400`, `403` captcha, `409` emails are off, `429`; for `purpose: 'contact'` also `401` without a session, `403 recent_sign_in_required` |
| `POST`   | `/customer-auth/phone-link`     | public   | send a link to a phone → `202`; `400` also for a number that is not a domestic mobile, the rest as for `/link`                                                        |
| `POST`   | `/customer-auth/verify`         | public   | `201 { token, expiresAt, customer, returnTo? }`; `400` malformed token, `401` any other failure                                                                       |
| `POST`   | `/customer-auth/logout`         | customer | ends the current session → `204`                                                                                                                                      |
| `GET`    | `/customers/me`                 | customer | `{ id, email, verifiedPhone, name, phone, locale }`; one of `email`, `verifiedPhone` can be null                                                                      |
| `PATCH`  | `/customers/me`                 | customer | `{ name?, phone?, locale? }` → profile; `400`                                                                                                                         |
| `DELETE` | `/customers/me`                 | customer | deletes the account → `204`; `403 recent_email_sign_in_required` when it has both contacts                                                                            |
| `GET`    | `/customers/me/contacts`        | customer | `{ canAdd, canRemove }`: what this session may change now                                                                                                             |
| `POST`   | `/customers/me/contacts`        | customer | `{ token, join? }` adds the contact of a link → profile; [refusals](#contacts)                                                                                        |
| `DELETE` | `/customers/me/contacts/{kind}` | customer | removes the `email` or the `phone` → `204`; `403`, `409`                                                                                                              |
| `GET`    | `/orders/mine`                  | customer | the customer's orders, cursor page ([Orders](../orders/orders.md#orders-of-a-customer))                                                                               |

`PATCH /customers/me`: each field omitted (unchanged) or `null` (clears it); `name` is trimmed, 1–200; `phone` uses the shared phone schema; `locale` must be one of `LOCALES` (else `400`). An empty body returns the profile; unknown keys are ignored.

**Deleting the account** deletes the row with its [address book](#address-book) and its [cart](../cart/cart.md#account-cart) and ends all sessions. The orders stay with `customer_id = null`. Signing in again with the same email or phone creates a new account, which sees the old orders by that contact. An account with both contacts is deleted only after a recent sign-in **by the email**, for the same reason as [removing a contact](#contacts).

Code that writes rows of a customer together with other locks calls `CustomersService.hold(tx, id)` **first**: it keeps the account from being deleted until the transaction ends (`FOR KEY SHARE`; false when it is already gone). Taking the customer after its cart would deadlock with a deletion ([lock order](../cart/cart.md#locks)).

### Locks of a whole account

Deleting, joining and changing contacts lock the account with [`CustomerLocks`](../../../apps/api/src/customers/customer-locks.ts), first in the transaction:

1. The orders of the account that goes away. A payment or a refund locks only the order, but PostgreSQL needs the customer too when one transaction updates the order twice (it checks the foreign key again). With the customer locked first, the two would deadlock ([journal](journal.md)).
2. The customers, `FOR UPDATE`, in id order, so two joins in opposite directions wait for each other. This also waits for an order being placed.
3. The orders again with `NOWAIT`: one placed between 1 and 2 may be in a payment already, and waiting for it now could deadlock.

`CustomerLocks.run` repeats the transaction, up to 3 times, when step 3 finds a locked order, when the accounts changed meanwhile, or when the unique index refuses the contact because of a first sign-in at the same moment. Then the answer is `409`.

## Contacts

IAM-09 ([#236](https://github.com/DevAgassi/flower-network/issues/236), [ADR-17](../../decisions/ADR-017-second-contact.md)). An account can have an email and a phone and sign in with either.

**Adding.** The signed-in customer asks for a link with `purpose: 'contact'`; the session must be recent. The link opens `/<locale>/account/contact/confirm#<token>` (in a phone message `/<locale>/a#<token>`), and the page sends the token to `POST /customers/me/contacts` with the session.

- **The link works only for the account that asked for it.** Otherwise an attacker could send a link to their own mailbox, talk somebody into opening it, and then sign in to that person's account.
- It shares the captcha and the [limits](#limits) with the sign-in links, and it can also sign in to the account of its own contact at `verify`. So nobody can use up the links of a contact and lock its owner out.

| Answer | `code`                    | When                                                                        |
| ------ | ------------------------- | --------------------------------------------------------------------------- |
| `200`  |                           | added; also when the account has this contact already                       |
| `403`  | `recent_sign_in_required` | the session was signed in more than 30 minutes ago                          |
| `403`  | `link_of_other_account`   | a sign-in link, or a link that another account asked for                    |
| `404`  |                           | the link is unknown, used or expired                                        |
| `409`  | `other_account`           | the contact has an account: ask the customer, then repeat with `join: true` |
| `409`  | `accounts_conflict`       | that account has both contacts; one of them must be removed there first     |
| `409`  | `contact_kind_taken`      | this account already has another contact of the kind                        |
| `409`  | `address_book_full`       | joined, a list of the address book would have more than 20 entries          |

The link is spent only by `200`: it is taken from Redis as the last step before the commit, so of two parallel requests one rolls back.

**Joining** (`join: true`) keeps the signed-in account and deletes the other one, in one transaction:

- Orders move by `orders.customer_id`; `updated_at` stays.
- The cart lines are added, the larger quantity wins. The store and the coupon of the account that stays win when set.
- Addresses and recipients move without duplicates; a label of a duplicate fills an empty one.
- Name, contact phone and language fill only empty fields.
- The sessions of the deleted account end.

The cart and the orders belong to modules that import this one, so they register their part in [`CustomerParts`](../../../apps/api/src/customers/customer-parts.ts): `move`, and `lock` when their rows are also changed without holding the customer. **A new table with a `customer_id` needs a part there**, otherwise its rows go with the deleted account.

**Removing** needs a recent sign-in **by the email**, for either contact: `403 recent_email_sign_in_required`. A number can pass to a stranger, who then signs in with it but cannot throw out the owner of the mailbox. The only contact cannot be removed (`409 last_contact`). All other sessions of the account end. Guest orders found by the removed contact leave the list of the account.

**Message.** The email the account had before the change gets `customer.contact_changed`. An account without an email gets nothing: such an SMS would go around the limits of the phone links.

**Races** ([locks](#locks-of-a-whole-account)). Of two joins in opposite directions one waits and then finds the other account gone. An order being placed or paid is waited for and moved too. After a first sign-in with the same contact at the same moment the request looks again and answers `other_account`.

## Address book

IAM-06 ([#184](https://github.com/DevAgassi/flower-network/issues/184)). Two independent lists of a customer: delivery addresses and recipients. At checkout an entry only fills the form fields. An order never refers to an entry: the shipment keeps its own copy ([Shipments](../fulfillment/shipments.md)), so changing or deleting an entry never changes a placed order.

- `customer_addresses`: `label?` (≤ 100, "Home"), `address` (≤ 500), `latitude` and `longitude` (always set: zone, cost and route depend on the point).
- `customer_recipients`: `name` (≤ 200), `phone` (≤ 32). This is personal data of a person without an account: it is saved only when the customer asks for it.
- Both have `customer_id` with `ON DELETE CASCADE`, so they go with the account.

| Method   | Path                                                  | What                                                |
| -------- | ----------------------------------------------------- | --------------------------------------------------- |
| `GET`    | `/customers/me/addresses`, `/customers/me/recipients` | `{ items }`, newest first, the whole list           |
| `POST`   | `/customers/me/addresses`, `/customers/me/recipients` | `201` the entry; `400`; `409` when the list is full |
| `PUT`    | `/customers/me/addresses/{id}`, `…/recipients/{id}`   | replaces the whole entry; `400`, `404`              |
| `DELETE` | `/customers/me/addresses/{id}`, `…/recipients/{id}`   | `204`; `404`                                        |

- All need `X-Customer-Token`. An entry of another customer is `404`, like an unknown one.
- **Limit:** 20 entries per list (`MAX_SAVED_ENTRIES`), so the lists have no pagination. An addition locks the customer row first (`FOR NO KEY UPDATE`), so parallel requests cannot pass the limit or save a duplicate. The lock is not `FOR UPDATE` because an order being placed holds `FOR KEY SHARE` on the same row through its foreign key, and the two must not block each other.
- **Duplicates:** `POST` returns the existing entry, also when the list is full. Addresses are equal when the point is the same and the text differs only in case and spaces; a label in the body renames the existing entry. Recipients are equal when the phone digits are the same and the name differs only in case and spaces.
- **`PUT`, not `PATCH`:** the text and the point belong together, so a request cannot change one and silently keep the other.
- Staff do not see the address book; they see the address and recipient of an order.
- There is no default address: a wrong prefilled one costs a bouquet and a courier trip, so the customer always chooses.

## Staff read API and admin screen

IAM-08 ([#186](https://github.com/DevAgassi/flower-network/issues/186)). Staff with `customers:read` (owner, admin; not florist or courier, see [roles](../identity/roles.md)) read customer accounts. It is read-only: staff cannot edit or delete an account; the customer does it in their own account.

- `GET /customers`: cursor page of `CustomerRecord`, newest account first. Query: `limit`, `cursor`, `q`. `q` is 1-100 characters, trimmed: part of the email or the name, case-insensitive, with `%` and `_` literal (`likePattern`, in [`like-pattern.ts`](../../../apps/api/src/database/like-pattern.ts), shared with catalog, storefront, orders and procurement). A `q` written like a phone (only digits, spaces and `+ - . ( ) /`, at least 3 digits) also searches both phones, the contact and the verified one, for those digits; non-digits are ignored on both sides (`phoneContains`, in [`phone-search.ts`](../../../apps/api/src/database/phone-search.ts), shared with orders and shipments). `400`, `401`, `403`.
- `GET /customers/{id}`: one record. `404` unknown, `400` not a uuid, `401`, `403`.
- `CustomerRecord`: `id`, `email`, `verifiedPhone`, `name`, `phone`, `locale`, `createdAt`, `lastLoginAt` (null before the first sign-in).
- `GET /orders?customerId=<uuid>` (`orders:read`) lists the customer's orders: [Orders](../orders/orders.md#orders-of-a-customer).
- `CustomersModule` exports `CustomersService` for read-only use by other modules (`find`). The orders module reads customers only through it.

Admin screen: the menu item **Customers** (`customers:read`). `/customers` is the list with a search (`?q=` in the URL) and **Show more**. `/customers/$id` shows the profile and the customer's orders (number, placed at, store, channel, state, payment state, total). Each number opens the [order page](../orders/guides/orders-screen.md). Guide: [Find a customer](guides/customers-screen.md).

## Orders linking

- `POST /orders` accepts an optional `X-Customer-Token` and sets `orders.customer_id`. An invalid, expired or missing token places a guest order, never an error (`OptionalCustomerGuard`). The contact in the body stays required.
- `GET /orders/mine` returns orders with the customer's id **or** with no customer and the customer's verified email as the contact, or no email and the customer's verified phone: guest orders placed before the account existed. An order with an email is never shown by its phone: its messages go to the mailbox, and a mistyped phone must not show the address and the card text to a stranger. The phone is compared with `orders.contact_mobile`, the E.164 form of the typed contact phone.
- The orders module reads only its own table; it gets the `id` and the verified contacts of the customer from the guard. Details: [Orders](../orders/orders.md).

## Rules for other modules

- Never query `customers`. A foreign key to it is allowed (`orders.customer_id`).
- A customer route uses `@CustomerAuth()` (required) or `@UseGuards(OptionalCustomerGuard)` with `@Public()` and `@OptionalCustomer()` (a stale token must never break a public route). The customer comes from `@CurrentCustomer()`: `{ id, email, verifiedPhone }`, either contact can be null.
- Never use `@RequirePermission` on customer routes: customers have no role.

## Decisions

- **A link, no passwords:** nothing to leak and no reset flow.
- **A link, not a 6-digit code.** The first version used a code. A short code can be guessed, so it needs an attempt cap per email, and a cap that anyone can exhaust lets a stranger lock the owner out. A 256-bit token cannot be guessed, so there is no attempt cap to exhaust. Earlier links stay valid when a new one is requested, and the last one a limit allows lives until the window ends: nobody can lock the owner out.
- **A link to the phone as well** (IAM-05, [ADR-16](../../decisions/ADR-016-phone-sign-in.md)), for the same reason.
- **Turnstile, not reCAPTCHA** (IAM-04): free, usually without a puzzle, and no advertising profile of the visitor.
- **An outage of the captcha service does not stop sign-in** (IAM-04): the captcha is the second defence, the limits are the first.
- **Redis for links and sessions, nothing in PostgreSQL:** both are short-lived and expire by TTL.
- **Same answer everywhere:** `202` for any email or number, one `401` for every failed verification, so the API does not reveal accounts or the reason.
- **Two proofs in one request for a second contact** (IAM-09, [ADR-17](../../decisions/ADR-017-second-contact.md)): a recent session and a link. An old session left on a shared computer is not enough to take the account over.
- **Own header, not `Authorization`:** a customer token can never reach the staff guard.
- **The match of old orders is safe** because the link verified the email or the phone. A recycled number is the known limit of every phone login: its new owner signs in to the account of the previous one.

## Limits and not done yet

- A contact cannot be replaced in one step: add the second one, then remove the first.
- Staff cannot join accounts, and a join cannot be undone.
- A customer who lost the mailbox signs in by phone but cannot remove the email.
- Orders placed before IAM-05 have no `contact_mobile`, so a phone account does not list them. There was no production installation at that time.
- Not planned yet: marketing consent and loyalty.

Storefront side: [Account](../storefront/README.md#account).
