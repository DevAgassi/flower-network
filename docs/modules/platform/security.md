---
title: Security
module: platform
kind: reference
audience: [developer]
---

# Security

What we protect, from whom, and what stops an attack. Result of the audit before launch (PLT-24, [#285](https://github.com/DevAgassi/flower-network/issues/285), 2026-12-25). It was done by reading the code, with tests in our own local environment. It is not an external penetration test.

Found a hole? Follow [SECURITY.md](../../../SECURITY.md), not a public issue.

## Threat model

| We protect     | Worst case                                                          |
| -------------- | ------------------------------------------------------------------- |
| Money          | An order counted as paid without money, a refund to a stranger      |
| Stock          | Flowers sold twice, reserved by nobody or written off to hide theft |
| Personal data  | Names, phones, addresses and orders of customers in other hands     |
| Staff accounts | A stranger works as the owner                                       |

| Attacker                          | Starts with                                    |
| --------------------------------- | ---------------------------------------------- |
| Visitor or bot                    | The public site, any request to it             |
| Customer                          | Their own account and order links              |
| Dishonest or dismissed employee   | A session of their role in their location      |
| Someone who found a link or a log | An order link, a preview link, a line of a log |
| Compromised dependency            | Code that runs in our build or in a container  |

```mermaid
flowchart LR
  browser[Browser] -->|1| caddy[Caddy]
  provider[Payment provider] -->|2| caddy
  caddy --> web[Storefront server]
  caddy --> admin[Admin server]
  caddy -->|webhooks only| api
  web -->|3| api[API]
  admin -->|3| api
  api --> data[(PostgreSQL, Redis)]
  api -->|4| out[Payments, fiscal, mail, SMS, maps]
```

Data crosses from a less trusted side to a more trusted one at four places:

1. **Browser to us.** Nothing sent by a browser is believed: prices, roles, owners of data are looked up again.
2. **Provider to us.** A webhook counts only with a valid signature.
3. **Our servers to the API.** The storefront and the admin have no rights of their own: they pass on the visitor's token and address.
4. **Us to third parties.** Only to hosts from the configuration, never to an address from a request.

## Result by area

### Access of staff

- Every route needs a session unless it is marked `@Public()`; the role, the locations and the status of the person are read again on every request, so a dismissal works at once. [Sessions](../identity/sessions.md), [roles](../identity/roles.md).
- [`access.e2e-spec.ts`](../../../apps/api/test/access.e2e-spec.ts) takes **every** route from `openapi.json` and checks: `401` without a session, `403` for each role without the permission, `403` for a florist who asks for another location. A new route is covered without touching the test.
- Routes that need only a session are a fixed list in the same test: the person's own profile, and the catalog and locations that every role works with. A new one fails the test until somebody adds it on purpose.
- Documents of another location, opened by their id (orders, returns, refunds, write-offs, transfers, counts, assemblies, shifts, fiscal documents), are covered by the e2e tests of each module.
- Nobody changes their own role or status, and the last active owner cannot be removed.
- **Fixed:** simultaneous guesses of a password could get past the limit of failed sign-ins; a sign-in that ran at the same moment as a password reset could keep a session made with the old password. [Journal](../identity/journal.md).
- **Added:** staff [change their own password](../identity/sessions.md#own-password), so a password given out by the owner does not have to stay.

### Access of customers

- Sign-in links are random (256 bits), work once and live 15 minutes. Changing a contact, and deleting an account that has both an email and a phone, need a recent sign-in. [Customers](../customers/README.md).
- An address, order or cart is always looked up together with the customer it belongs to. Tests: `customers`, `customer-contacts`, `address-book`, `account-cart`.
- A guest opens an order by a random link (256 bits). That page shows no name, phone or address. A cart and a [content preview](../content/README.md#preview) work the same way; a preview dies after 24 hours.
- Pages with a secret in the address are not indexed, and other sites get only our domain as the referrer. Caddy writes no access log.

### Admin in the browser

- The session token is in an `httpOnly`, `SameSite=Strict` cookie; server functions refuse requests that come from other sites, and check their input. [Browser and cookie](../identity/sessions.md#browser-and-cookie).
- No other site can show ours in a frame.
- Open: a full Content Security Policy (PLT-25) and two-factor sign-in (IAM-10).

### Money and stock

- Webhooks: the signature is checked first, each event is handled once, and an amount or currency other than expected does not make an order paid. [Payments](../payments/payments.md#webhooks).
- Prices, discounts and totals are always calculated on the server. A refund is limited by what was paid.
- Requests that create money or a stock movement take an idempotency key, and rows are locked, so a repeated or simultaneous request changes nothing twice.
- Test providers and test keys are refused in production at startup.

### Input and output

- Uploaded photos are recognised by content, limited in size and pixels, and written again as WebP, so nothing of the original file is served.
- Texts written by staff are blocks and Markdown without HTML; links are only `http(s)`, `mailto`, `tel` and addresses on our site. No code inserts raw HTML.
- Raw SQL holds only constants; values are always parameters.

### Personal data

| Where                       | What                                    | How long                                                            |
| --------------------------- | --------------------------------------- | ------------------------------------------------------------------- |
| Customer account            | Name, contacts, address book, cart      | Until the customer deletes it                                       |
| Orders                      | Contact and recipient, delivery address | Not deleted; after the account is deleted they are linked to nobody |
| Notifications               | Address or phone, text                  | [180 days](../notifications/README.md#retention)                    |
| Messages of payment systems | What the provider sent                  | [180 days](../payments/payments.md#payload-retention) by default    |
| Backups                     | Everything above, encrypted             | The last 4 full copies                                              |

- **Fixed:** the text after `?` in an address (a search by a phone number, for example) was written to logs and traces. Now only the path is. [Logs](observability.md#logs).
- Errors of the database are logged without the values.

### Dependencies and CI

- CI stops on a known high or critical vulnerability in production packages (`pnpm audit`) and in the images (Trivy). CodeQL reads our code. [What runs](../../process/ci.md#what-runs).
- Actions and the scanner are pinned by commit or content, so a moved tag brings no foreign code. Dependabot proposes the updates.
- The runtime images contain no npm: nothing installs packages there.
- The whole git history was scanned for secrets (gitleaks, 206 commits): none. GitHub also blocks a push with a known kind of secret.

### Server

- Only Caddy is open to the internet; the API domain answers payment webhooks and nothing else. [Network](deployment.md#network).
- Our containers run without root, without Linux capabilities and with a read-only file system. No container can gain new rights.
- SSH only with keys, firewall, automatic updates of the system: [runbook](runbook.md#first-installation).

## Known and accepted

| What                                                                                  | Why it stays                                                                                 |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Whoever knows a staff email can block its sign-in for 15 minutes with wrong passwords | The alternative is unlimited guessing. Sessions that are already open keep working           |
| The open order feed of a dismissed employee closes within 15 minutes, not at once     | It carries only the number and state of an order; every other request is refused immediately |
| A sign-in link is stored in the text of its notification                              | The sender needs it; it is dead after one use or 15 minutes                                  |

## Rules for new code

- A new route: permission, location check, and for a public one a rate limit. The tests above tell what is missing.
- A secret goes into a header or a body, never after `?`.
- A new place with personal data gets a row in the table above and a time after which it is deleted.
- An exploitable finding goes to a private advisory first; the public text appears after the fix is released.
