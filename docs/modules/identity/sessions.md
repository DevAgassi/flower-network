---
title: Sign-in and sessions
module: identity
kind: reference
audience: [developer]
---

# Sign-in and sessions

Staff sign in with email and password and get an opaque session token. Every request then sends `Authorization: Bearer <token>`; a global guard turns it into `request.user`. Issue: [#31](https://github.com/DevAgassi/flower-network/issues/31). Storefront customers are not staff: they sign in with an emailed one-time link, have their own sessions and the header `X-Customer-Token` ([Customers](../customers/README.md)).

## API

| Endpoint                                 | Auth    | Response                                                               |
| ---------------------------------------- | ------- | ---------------------------------------------------------------------- |
| `POST /auth/login` `{ email, password }` | public  | `201 { token, expiresAt, user }`; `400`, `401`, `429`                  |
| `POST /auth/logout`                      | session | `204`                                                                  |
| `GET /auth/me`                           | session | `200 { id, email, name, role, permissions, locations, locale }`; `401` |
| `PATCH /auth/me` `{ locale }`            | session | `200` the same user; `400`, `401`                                      |

`locale` is `string | null`. `PATCH /auth/me` changes only the caller's own profile and needs no permission beyond a session. The value must be exactly one of `LOCALES` (case-insensitive, stored as spelled there), otherwise `400`; `null` clears the setting. It is stored in `users.locale` (`varchar(35)`, nullable) and comes first when the web chooses a language ([Localization](../platform/localization.md#choosing-the-locale)).

```ts
import { createApiClient } from '@flower/api-client';

const api = createApiClient(API_URL);
const { data } = await api.POST('/auth/login', { body: { email, password } });

const authed = createApiClient(API_URL, {
  headers: { Authorization: `Bearer ${data.token}` },
});
const { data: me } = await authed.GET('/auth/me');
```

The browser never calls the API directly: the admin's server functions do ([Admin](../../apps/admin.md#session)), and keep the token in a cookie on the admin domain. No ambient cookie on the API means no CSRF exposure there; the POS and a mobile app use the same bearer scheme.

### Browser and cookie

The admin stores the token from `POST /auth/login` in a cookie named `__Host-session` in production (`Secure`, `Path=/`) and `session` in development (no HTTPS). It is `httpOnly` (JavaScript never sees it) and `SameSite=Strict` (cross-site requests carry no session), lives 7 days at most (the absolute lifetime) and is deleted on a `401` and on logout. The API still decides validity.

## Protecting routes

`AuthGuard` is registered globally (`APP_GUARD` in `IdentityModule`): **every route requires a session** unless marked public.

```ts
@Public()               // on a controller or a single route: no session needed
@Controller('health')
export class HealthController { … }

@ApiBearerAuth()        // documents the requirement in openapi.json
@Get('me')
me(@CurrentUser() user: AuthenticatedUser) { … }   // the signed-in user
```

- Public today: `GET /health`, `GET /metrics`, `POST /auth/login`, and `/docs` (served outside Nest's router).
- The guard also rejects a valid session whose user is disabled or deleted.
- `openapi.spec.ts` fails when an operation has no bearer requirement and is not in its list of public operations — a forgotten `@ApiBearerAuth()` is caught by CI.
- A route can also require a permission: `@RequirePermission('staff:manage')` → `403` for other roles. See [Roles, permissions and locations](roles.md).

## Users

Table `users` (module `identity`): `id` (UUIDv7), `email` (unique, stored lowercased — a check constraint enforces it), `name`, `password_hash`, `role` ([roles](roles.md)), `status` (`active` / `disabled`), `public_metadata` / `private_metadata` (`jsonb`, [conventions](../platform/database.md#conventions)), `last_login_at`, `created_at`, `updated_at`. All access goes through `UsersService`.

## Passwords

`scrypt` from `node:crypto` with OWASP parameters (N = 2^17, r = 8, p = 1, 16-byte salt, 32-byte key), stored as `scrypt$N$r$p$<salt>$<hash>`. Passwords are NFKC-normalised before hashing, so the same text typed on different keyboards matches. Verification is constant-time.

Why not Argon2id: `crypto.argon2` exists since Node 24.7 but is still experimental. Because each hash carries its algorithm and parameters, switching later is a rehash at the next successful login.

## Sessions

- Token: 32 random bytes, base64url. Redis stores only its SHA-256: `session:<sha256>` → `{ userId, createdAt }`.
- **Idle timeout 12 h** (TTL on the key, extended by every request) and **absolute lifetime 7 days** (checked against `createdAt`).
- `user-sessions:<userId>` lists a user's session hashes, so `UsersService.setStatus(id, 'disabled')` ends all of them at once.
- Logout deletes the session; a deleted or expired session answers `401 Sign in required`.

## Login limits

- 5 failed logins for an email, or 20 from an IP, within 15 minutes → `429` until the window (started by the first failure) passes — even with the right password.
- Besides, the `login` group of the [rate limits](../platform/rate-limits.md) allows 60 requests per 15 minutes per address, failed or not.
- A successful login resets the email's counter. Email counters use a SHA-256 of the email as key: no personal data in key names.
- Unknown email, wrong password and disabled user all answer the same `401 Invalid email or password` after the same amount of hashing work, so emails cannot be discovered.
- `request.ip` is the client address. Behind the admin server (and any reverse proxy) it comes from `X-Forwarded-For` only through the proxies listed in `TRUST_PROXY` ([Configuration](../platform/configuration.md#trust_proxy)); a header from any other peer is ignored. Without the list every staff member would share the admin server's address and 20 typos network-wide would lock everyone out. The admin appends the address it received the request from to the header. In development every client is loopback, so all resolve to `::1`; production must list the addresses of the admin server and the reverse proxy.

## Creating users

The first owner is made from the command line; after that the owner and admins manage staff through [`/staff`](roles.md#staff-api) (screens: [Manage staff](../admin-ui/guides/staff.md)):

```bash
pnpm --filter @flower/api user:create --email owner@example.com --name "Owner Name" --role owner
# Created owner owner@example.com (01a1fe79-…).
# Password (shown once): …
```

The password is generated and printed once; it is not stored anywhere in plain text. Uses the database and Redis from the environment (`DATABASE_URL`, `REDIS_URL`).

## Rules

- Never log tokens, passwords or password hashes.
- Other modules identify the user only through `@CurrentUser()` / `request.user`; they never read sessions or the `users` table.
- New routes are protected automatically; add `@ApiBearerAuth()` so the contract says so, or `@Public()` (and the openapi test list) when a route must be open.
