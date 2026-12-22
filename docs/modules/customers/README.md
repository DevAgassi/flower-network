---
title: Customers
module: customers
kind: reference
audience: [developer]
---

# Customers

The optional storefront account (ADR-3). A customer can still order as a guest with a phone number; an account adds one place to see their orders, saved delivery addresses and recipients, and a prefilled checkout. Sign-in is passwordless: a one-time link sent by email. A customer is never a staff user (those are `users`, see [Identity](../identity/README.md)).

Roadmap: IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67)), IAM-06 ([#184](https://github.com/DevAgassi/flower-network/issues/184), address book), IAM-07 ([#185](https://github.com/DevAgassi/flower-network/issues/185), the [cart of the account](../cart/cart.md#account-cart)), IAM-04 ([#181](https://github.com/DevAgassi/flower-network/issues/181), [captcha](#captcha)) in [ROADMAP.md](../../../ROADMAP.md) · Decision: [ADR-3](../../decisions/ADR-003-guest-orders-and-customer-accounts.md)

## Pieces

| Piece                                            | Code                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table `customers`                                | [`customers.schema.ts`](../../../apps/api/src/customers/customers.schema.ts)                                                                                                                                                                                                                                                                               |
| Sign-in links (Redis)                            | [`customer-links.ts`](../../../apps/api/src/customers/customer-links.ts)                                                                                                                                                                                                                                                                                   |
| Captcha (IAM-04)                                 | [`captcha/`](../../../apps/api/src/captcha/)                                                                                                                                                                                                                                                                                                               |
| Limits (Redis)                                   | [`customer-auth-limiter.ts`](../../../apps/api/src/customers/customer-auth-limiter.ts)                                                                                                                                                                                                                                                                     |
| Sessions (Redis)                                 | [`customer-session.store.ts`](../../../apps/api/src/customers/customer-session.store.ts)                                                                                                                                                                                                                                                                   |
| Sign-in flow                                     | [`customer-auth.service.ts`](../../../apps/api/src/customers/customer-auth.service.ts)                                                                                                                                                                                                                                                                     |
| Guards, `@CustomerAuth()`, `@OptionalCustomer()` | [`customer.guard.ts`](../../../apps/api/src/customers/customer.guard.ts)                                                                                                                                                                                                                                                                                   |
| Profile, deletion                                | [`customers.service.ts`](../../../apps/api/src/customers/customers.service.ts)                                                                                                                                                                                                                                                                             |
| Endpoints                                        | [`customer-auth.controller.ts`](../../../apps/api/src/customers/customer-auth.controller.ts), [`customers.controller.ts`](../../../apps/api/src/customers/customers.controller.ts)                                                                                                                                                                         |
| Staff read (IAM-08)                              | [`customers-staff.controller.ts`](../../../apps/api/src/customers/customers-staff.controller.ts), [`customer-search.ts`](../../../apps/api/src/customers/customer-search.ts)                                                                                                                                                                               |
| Address book (IAM-06)                            | [`address-book.service.ts`](../../../apps/api/src/customers/address-book.service.ts), [`address-book.controller.ts`](../../../apps/api/src/customers/address-book.controller.ts), [`address-book.contract.ts`](../../../apps/api/src/customers/address-book.contract.ts), [`address-book-match.ts`](../../../apps/api/src/customers/address-book-match.ts) |
| Contracts                                        | [`customers.contract.ts`](../../../apps/api/src/customers/customers.contract.ts)                                                                                                                                                                                                                                                                           |

Tests: unit specs next to the code, [`address-book.e2e-spec.ts`](../../../apps/api/test/address-book.e2e-spec.ts) and [`customers.e2e-spec.ts`](../../../apps/api/test/customers.e2e-spec.ts), [`captcha.e2e-spec.ts`](../../../apps/api/test/captcha.e2e-spec.ts) (need PostgreSQL and Redis; the unit specs use a fake Redis, [`fake-redis.ts`](../../../apps/api/test/fake-redis.ts)).

## Model

Table `customers`: `id` (UUIDv7), `email` (unique, `varchar(254)`, stored lowercased, CHECK `customers_email_lowercase`), `name?` (≤ 200), `phone?` (≤ 32), `locale?` (≤ 35, one of `LOCALES`), `last_login_at?`, `created_at`, `updated_at`.

The email is the login. It is verified by the link, so the first successful sign-in creates the row and later ones reuse it (`INSERT … ON CONFLICT (email) DO UPDATE`, which sets `last_login_at`). Sign-up and sign-in are one flow.

## Sign-in flow

1. `POST /customer-auth/link { email, locale?, returnTo?, captchaToken? }` answers `202` whether or not the account exists. The email is lowercased; `locale` must be one of `LOCALES` (else `400`), default: network language (settings, then `DEFAULT_LOCALE`). `returnTo` is optional: a same-site relative path (≤ 2000 characters, one leading `/`, no `//`, no backslash, no control characters), else `400`.
2. The service checks the [captcha](#captcha) (`403`), counts the request in the [limit](#limits), makes a token, stores it in Redis and, in one database transaction, queues the mail (`Notifications.enqueue`, template `customer.sign_in_link`, variables `url` and `minutes`). The link is `STOREFRONT_URL/<locale>/account/sign-in/confirm#<token>`. The token is stored **before the commit**: a mail is never delivered without a stored link.
3. The confirm page reads the token from the fragment and, when the visitor presses the button, calls `POST /customer-auth/verify { token }`. On success it creates or finds the customer and a session and answers `201 { token, expiresAt, customer, returnTo? }`. A malformed token (not 43 base64url characters) is `400`; an unknown, used or expired link is `401 Invalid or expired link`.

### Links

- Token: 32 random bytes, base64url. Redis key `customer-link:<sha256(token)>` holds JSON `{ email, returnTo? }` with a TTL of 15 minutes (`LINK_TTL_SECONDS`). Neither the token nor the address is in a key name.
- Several links of one email can be valid at once: a new request never revokes an earlier one.
- Verification takes the key with `GETDEL`, so a link works once, even under parallel requests.
- The token is in the URL **fragment**: browsers never send it to a server, so it stays out of access logs and `Referer`. Mail scanners that open the link do not sign anyone in: the confirm page signs in only when the visitor presses the button (a POST).
- The link sits in the `notifications` row variables until [retention](../notifications/README.md#retention) (180 days). That is harmless: the token is dead after 15 minutes and after one use. It is never logged.

### Limits

Counted in Redis, a window starts with the first request and lasts 15 minutes. Over the limit the answer is `429`.

| Limit                | Value |
| -------------------- | ----- |
| Links sent per email | 3     |

A blocked request counts too. There is no verification limit per email (a 256-bit token cannot be guessed). Per address, the `link-send` group allows 20 links per 15 minutes (all public routes: [Rate limits](../platform/rate-limits.md)); it is generous because shared addresses (CGNAT) would let one visitor block others. `verify` and `logout` count only under the `write` group. The storefront's server functions send `X-Forwarded-For` on every API call ([`forwarded-for.ts`](../../../apps/web/src/lib/forwarded-for.ts)); the API honours it only through the proxies in [`TRUST_PROXY`](../platform/configuration.md#trust_proxy).

The link TTL must be at least the window (a unit test asserts it), see the decision below.

### Captcha

The limits stop one client. The captcha stops many addresses with a few requests each, which would send our mail to strangers and ruin the reputation of the sending domain. Code: [`captcha/`](../../../apps/api/src/captcha/).

- `CAPTCHA_PROVIDER` ([configuration](../platform/configuration.md#variables)) is `turnstile` (Cloudflare Turnstile) or `none`. A provider implements `CaptchaProvider`, so a second one is one class.
- `GET /customer-auth/captcha` answers `{ provider, siteKey }`; `siteKey` is null with `none`. The storefront has no captcha settings of its own.
- With a provider, `POST /customer-auth/link` needs the widget's `captchaToken`. Missing, wrong, expired (5 minutes) or already used: always the same `403`. A token that is not 1-2048 printable characters is `400`.
- The token is checked **after** the locale, because checking spends it, and **before** the per-email limit, so a script without a token cannot use up the links of someone else's email.
- **When Turnstile gives no verdict the request goes through**: no answer in 5 seconds, a network error, a `5xx`, an answer that is not a verdict (for example an HTML page), `internal-error` or our key refused. The limits still hold, `captcha_checks_total{result="unavailable"}` counts it and an error is logged at most once a minute. Every other answer rejects the token, so a crafted token cannot look like an outage. A missing token is refused even during an outage.
- The visitor's address is not sent to siteverify. The visitor's browser does contact Cloudflare, but only on the sign-in page.

To turn it on: in the Cloudflare dashboard create a Turnstile widget (mode Managed) with the storefront's host name, then set `CAPTCHA_PROVIDER=turnstile`, `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` for the API and the worker (they share one environment check) and restart them. The site itself does not have to be on Cloudflare. If Turnstile is down for visitors, so that the widget gives them no token, `CAPTCHA_PROVIDER=none` and a restart open the form again. Locally use the [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) from `.env.example`.

## Sessions

- Token: 32 random bytes, base64url. Redis keeps only its SHA-256 in `customer-session:<sha256>` (hash `customerId`, `createdAt`); `customer-sessions:<customerId>` is the set of a customer's sessions, so deleting the account ends them all.
- Idle timeout 30 days, extended by every request; absolute lifetime 90 days.
- A separate Redis namespace from staff sessions ([Sign-in and sessions](../identity/sessions.md)).
- Transport: header `X-Customer-Token`, never `Authorization`. The staff `AuthGuard` reads only `Authorization`, so a customer token is no staff session and a staff token is no customer token.

## API

Tags `customer-auth` and `customers`. Customer routes are `@Public()` for the staff guard and carry `@CustomerAuth()` (`CustomerGuard`, `401` without a valid token). In `openapi.json` they have no `security` entry but a required `X-Customer-Token` header, and they are in the public list of [`openapi.spec.ts`](../../../apps/api/src/openapi/openapi.spec.ts).

| Method   | Path                     | Access   | What                                                                                            |
| -------- | ------------------------ | -------- | ----------------------------------------------------------------------------------------------- |
| `GET`    | `/customer-auth/captcha` | public   | the captcha of the form: `{ provider, siteKey }`                                                |
| `POST`   | `/customer-auth/link`    | public   | send a link → `202`; `400`, `403` captcha, `429`                                                |
| `POST`   | `/customer-auth/verify`  | public   | `201 { token, expiresAt, customer, returnTo? }`; `400` malformed token, `401` any other failure |
| `POST`   | `/customer-auth/logout`  | customer | ends the current session → `204`                                                                |
| `GET`    | `/customers/me`          | customer | `{ id, email, name, phone, locale }`                                                            |
| `PATCH`  | `/customers/me`          | customer | `{ name?, phone?, locale? }` → profile; `400`                                                   |
| `DELETE` | `/customers/me`          | customer | deletes the account → `204`                                                                     |
| `GET`    | `/orders/mine`           | customer | the customer's orders, cursor page ([Orders](../orders/orders.md#orders-of-a-customer))         |

`PATCH /customers/me`: each field omitted (unchanged) or `null` (clears it); `name` is trimmed, 1–200; `phone` uses the shared phone schema; `locale` must be one of `LOCALES` (else `400`). An empty body returns the profile; unknown keys are ignored.

**Deleting the account** deletes the row with its [address book](#address-book) and its [cart](../cart/cart.md#account-cart) and ends all sessions. The orders stay with `customer_id = null`. Signing in again with the same email creates a new account, which sees the old guest orders by email.

Code that writes rows of a customer together with other locks calls `CustomersService.hold(tx, id)` **first**: it keeps the account from being deleted until the transaction ends (`FOR KEY SHARE`; false when it is already gone). Deleting locks the customer and then its rows, so taking the customer last would deadlock ([lock order](../cart/cart.md#locks)).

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

- `GET /customers`: cursor page of `CustomerRecord`, newest account first. Query: `limit`, `cursor`, `q`. `q` is 1-100 characters, trimmed: part of the email or the name, case-insensitive, with `%` and `_` literal (`likePattern`, in [`like-pattern.ts`](../../../apps/api/src/database/like-pattern.ts), shared with catalog, storefront, orders and procurement). A `q` written like a phone (only digits, spaces and `+ - . ( ) /`, at least 3 digits) also searches the phone for those digits; non-digits are ignored on both sides (`phoneContains`, in [`phone-search.ts`](../../../apps/api/src/database/phone-search.ts), shared with orders and shipments). `400`, `401`, `403`.
- `GET /customers/{id}`: one record. `404` unknown, `400` not a uuid, `401`, `403`.
- `CustomerRecord`: `id`, `email`, `name`, `phone`, `locale`, `createdAt`, `lastLoginAt` (null before the first sign-in).
- `GET /orders?customerId=<uuid>` (`orders:read`) lists the customer's orders: [Orders](../orders/orders.md#orders-of-a-customer).
- `CustomersModule` exports `CustomersService` for read-only use by other modules (`find`). The orders module reads customers only through it.

Admin screen: the menu item **Customers** (`customers:read`). `/customers` is the list with a search (`?q=` in the URL) and **Show more**. `/customers/$id` shows the profile and the customer's orders (number, placed at, store, channel, state, payment state, total). Each number opens the [order page](../orders/guides/orders-screen.md). Guide: [Find a customer](guides/customers-screen.md).

## Orders linking

- `POST /orders` accepts an optional `X-Customer-Token` and sets `orders.customer_id`. An invalid, expired or missing token places a guest order, never an error (`OptionalCustomerGuard`). The contact in the body stays required.
- `GET /orders/mine` returns orders with the customer's id **or** with no customer and the customer's (verified) email as `contact_email`: guest orders placed before the account existed.
- The orders module reads only its own table; it gets `id` and `email` of the customer from the guard. Details: [Orders](../orders/orders.md).

## Rules for other modules

- Never query `customers`. A foreign key to it is allowed (`orders.customer_id`).
- A customer route uses `@CustomerAuth()` (required) or `@UseGuards(OptionalCustomerGuard)` with `@Public()` and `@OptionalCustomer()` (a stale token must never break a public route). The customer comes from `@CurrentCustomer()`: `{ id, email }`.
- Never use `@RequirePermission` on customer routes: customers have no role.

## Decisions

- **Email link, no passwords:** nothing to leak and no reset flow. Phone sign-in needs a verified phone, i.e. an SMS or Viber channel, which does not exist yet (ADR-5: email first).
- **A link, not a 6-digit code.** The first version used a code. A short code can be guessed, so it needs an attempt cap per email, and a cap that anyone can exhaust lets a stranger lock the owner out. A 256-bit token cannot be guessed, so there is no attempt cap to exhaust. Earlier links stay valid when a new one is requested and live at least as long as the sending window, so whenever the per-email limit is reached, the mailbox already holds a valid link: nobody can lock the owner out.
- **Turnstile, not reCAPTCHA** (IAM-04): free, usually without a puzzle, and no advertising profile of the visitor.
- **An outage of the captcha service does not stop sign-in** (IAM-04): the captcha is the second defence, the limits are the first.
- **Redis for links and sessions, nothing in PostgreSQL:** both are short-lived and expire by TTL.
- **Same answer everywhere:** `202` for any email, one `401` for every failed verification, so the API does not reveal accounts or the reason.
- **Own header, not `Authorization`:** a customer token can never reach the staff guard.
- **Email match for old orders is safe** because the email is verified by the link.

## Limits and not done yet

Planned ([ROADMAP](../../../ROADMAP.md), epic E_IAM_S4):

- IAM-05: sign-in by phone with a one-time link by SMS or Viber (after NTF-03, the SMS / Viber channel).

Not planned yet: marketing consent and loyalty.

Storefront side: [Account](../storefront/README.md#account).
