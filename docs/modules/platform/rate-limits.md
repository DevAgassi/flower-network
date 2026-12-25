---
title: Rate limits on public API routes
module: platform
kind: reference
audience: [developer]
---

# Rate limits on public API routes

Every `@Public()` route of the API has a limit per client address, or is exempt by a written decision. Over the limit the API answers `429` with `Retry-After`.

Code: [`apps/api/src/rate-limit/`](../../../apps/api/src/rate-limit/) · Issue: [#220](https://github.com/DevAgassi/flower-network/issues/220)

## Why

Automated attacks probe internet-facing applications at machine speed: bursts of varied requests, rapid retries, password spraying, enumeration of APIs. Public routes are open to everyone, so some are expensive (the storefront search is an `ilike '%…%'` scan without an index), some create things (carts, orders, payments, e-mails with sign-in links), and a coupon code can be guessed through `PUT /cart/coupon` without a cap.

## How it works

- **Route groups.** A public route declares its groups with `@RateLimit([...], note?)`; a request counts in each of them. The global `RateLimitGuard` does the counting; a route without the decorator is not limited (staff routes behind a session).
- **Counters.** [`RateLimiter`](../../../apps/api/src/rate-limit/rate-limiter.ts) keeps them in Redis under `rate:<group>:<address>`, shared by every API instance. A fixed window per group and address starts with the first request (`INCR`, then `EXPIRE … NX`) and is not extended. Rejected requests count too, so a client that keeps hammering stays blocked until the window ends. One Redis round trip (`MULTI`) per request.
- **Client address.** `request.ip`, already resolved through [`TRUST_PROXY`](configuration.md#trust_proxy), turned into a key by [`clientAddressKey`](../../../apps/api/src/rate-limit/client-address.ts): IPv4 as it is, an IPv4-mapped IPv6 address as its IPv4, any other IPv6 address as its `/64` network (a subscriber usually gets a whole `/64`, so single addresses would let one client rotate through billions), and `unknown` when there is no usable address. Keys hold no personal data beyond the network address.
- **Answer.** `429` with the standard error body and `Retry-After`: seconds until the window ends (from `PTTL`, rounded up: Redis' `TTL` rounds to the nearest second, so a client honouring it could come back early), the longest of the exceeded groups. The storefront passes it on to the browser as its own `429` + `Retry-After` ([Errors and API outages](../storefront/README.md#errors-and-api-outages)).
- **Fail open.** When Redis cannot be reached the request goes through: the limits protect capacity, and a storefront that stops selling during a Redis outage costs more than an unlimited minute. Each such request counts in `rate_limit_failures_total`; a warning is logged at most once a minute.

## Groups

Limits are per client address ([`DEFAULT_GROUP_LIMITS`](../../../apps/api/src/rate-limit/rate-limit.policy.ts)).

- `read`: 600 per 1 min. `GET` of `/storefront/*`, `/settings`, `/setup`, `/payments/methods`, `/availability`, `/cart`, `/cart/shipping-rates`, `/cart/delivery-slots`, `/orders/guest`, `/orders/mine`, `/customer-auth/options`, `/customers/me`, `/customers/me/addresses`, `/customers/me/recipients`, `/customers/me/contacts`.
- `search`: 120 per 1 min. `GET /storefront/products` and `GET /storefront/filters`, in addition to `read`, and only with a non-empty `q` (plain catalog pages are `read` only). One search on the storefront is two requests, so it is 60 searches.
- `geocode`: 60 per 1 min. `POST /geocoding/search`, `POST /geocoding/reverse`: each can be a request to an outside service ([Address search](../fulfillment/address-search.md)).
- `write`: 120 per 1 min. `POST /cart/merge`, `PUT /cart/location`, `PUT` and `DELETE /cart/items/{variantId}`, `DELETE /cart/coupon`, `PATCH` and `DELETE /customers/me`, `POST`, `PUT` and `DELETE` of `/customers/me/addresses` and `/customers/me/recipients`, `POST` and `DELETE` of `/customers/me/contacts`, `POST /customer-auth/verify`, `POST /customer-auth/logout`.
- `cart-create`: 60 per 1 h. `POST /cart`.
- `coupon`: 20 per 15 min. `PUT /cart/coupon`.
- `order-create`: 20 per 10 min. `POST /orders`.
- `payment-start`: 20 per 10 min. `POST /orders/guest/payments`.
- `link-send`: 20 per 15 min. `POST /customer-auth/link`; the per-email limit of 3 and the [captcha](../customers/README.md#captcha) stay ([Customers](../customers/README.md#limits)).
- `phone-link`: 20 per 1 h. `POST /customer-auth/phone-link`; the limits of 5 per number in 24 hours and of the whole network ([`PHONE_LINKS_PER_HOUR`](configuration.md#variables)) and the captcha stay ([Customers](../customers/README.md#limits)).
- `login`: 60 per 15 min. `POST /auth/login`, `POST /setup/owner`; the failure limits of `LoginLimiter` stay ([Sessions](../identity/sessions.md#login-limits)).

The values are generous on purpose: many visitors share one address (offices, mobile networks), and the storefront server makes several API calls per page.

## Exemptions

`@NoRateLimit(reason)` marks a public route as deliberately not limited:

- `GET /health`: probes call it all the time.
- `POST /payments/webhooks/{provider}`: a lost callback loses a payment state, and providers sign their callbacks.

## In the contract

`@RateLimit` adds a `429` response with the `Retry-After` header and `x-rate-limit: { groups }` to the operation in `openapi.json`; `@NoRateLimit` adds `x-rate-limit: { exempt }`. A test in [`openapi.spec.ts`](../../../apps/api/src/openapi/openapi.spec.ts) fails when a public operation has neither, or a staff operation has one, so a new public route cannot ship without a decision.

## Limiting a new public route

Add `@RateLimit([...])` to the handler with the group that fits (a new group: add it to `RATE_LIMIT_GROUPS` and `DEFAULT_GROUP_LIMITS`, and list it here). Use `note` for the route's own reasons for a `429`. If the route must never be limited, add `@NoRateLimit(reason)`. Run `pnpm api:generate`.

## Metrics

- `rate_limit_rejections_total{group}`: requests answered `429`; label values are the fixed group list.
- `rate_limit_failures_total`: requests let through because Redis failed.

Both are served on the API metrics port ([Observability](observability.md#metrics)).

## Turning limits off

`RATE_LIMITS=off` disables every limit, for load tests on a staging copy. The environment check refuses it in production ([Configuration](configuration.md#variables)). The e2e config sets it, because every spec shares `127.0.0.1`; [`rate-limits.e2e-spec.ts`](../../../apps/api/test/rate-limits.e2e-spec.ts) overrides `RATE_LIMIT_POLICY` with small limits and runs against real Redis. The `limits` scenario of the [load tests](load-tests.md) floods the real limits.

## The storefront must forward the visitor's address

The storefront server calls the API on behalf of visitors. Every such call goes through `visitorApi()` and sends `X-Forwarded-For` ([Web](../../apps/web.md)). In production `TRUST_PROXY` must list the storefront server and the reverse proxy; otherwise every visitor shares one address and one limit.

## Not done

- WAF, CDN or bot protection, and attacks spread over many addresses: a service in front of the server ([Deployment](deployment.md#a-proxy-in-front)).
- Limits on staff routes: `AuthGuard` already requires a session.

The existing `LoginLimiter` and `CustomerAuthLimiter` stay as they are.
