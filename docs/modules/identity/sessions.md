---
title: Sign-in and sessions
module: identity
kind: reference
audience: [developer]
---

# Sign-in and sessions

Staff sign in with email and password and get an opaque session token. Every request then sends `Authorization: Bearer <token>`; a global guard turns it into `request.user`. Issue: [#31](https://github.com/DevAgassi/flower-network/issues/31). Storefront customers are not staff: they sign in with an emailed one-time link, have their own sessions and the header `X-Customer-Token` ([Customers](../customers/README.md)).

## API

| Endpoint                                                    | Auth    | Response                                                                                                       |
| ----------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| `POST /auth/login` `{ email, password }`                    | public  | `201 { token, expiresAt, user }`; `400`, `401`, `429`                                                          |
| `POST /auth/logout`                                         | session | `204`                                                                                                          |
| `GET /auth/me`                                              | session | `200 { id, email, name, role, permissions, locations, locale }`; `401`                                         |
| `PATCH /auth/me` `{ locale }`                               | session | `200` the same user; `400`, `401`                                                                              |
| `POST /auth/me/password` `{ currentPassword, newPassword }` | session | `200` like `POST /auth/login`; `400`, `401`, `403 wrong_password`, `429`                                       |
| `GET /setup`                                                | public  | `200 { ownerExists }`                                                                                          |
| `POST /setup/owner` `{ code, name, email, password }`       | public  | `201` like `POST /auth/login`; `400`, `403 setup_code_invalid`, `409 already_set_up`, `409 email_taken`, `429` |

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

- Public today: `GET /health`, `GET /metrics`, `POST /auth/login`, `GET /setup`, `POST /setup/owner`, the routes of the storefront and its customers ([Rate limits](../platform/rate-limits.md)), and `/docs` (served outside Nest's router).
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

## Own password

`POST /auth/me/password` changes the password of the signed-in person (screen: [Change your password](../admin-ui/guides/sign-in.md#change-your-password)).

- It asks for the current password: an unlocked computer is not enough to take over the account.
- The new one has 12 to 200 characters and differs from the current one.
- Success ends **all** sessions of the person and returns a new one for this browser.
- The password is replaced only if it is still the one that was checked. A login that was checking the old password at that moment does not get a session either.

## Login limits

- 5 failed logins for an email, or 20 from an IP, within 15 minutes → `429` until the window (started by the first failure) passes — even with the right password.
- An attempt is counted **before** the password is checked and taken back only when the password was right (or the check itself failed), so simultaneous guesses cannot slip past the limit ([`login-limiter.ts`](../../../apps/api/src/identity/login-limiter.ts)). A wrong current password in `POST /auth/me/password` counts the same way.
- Besides, the `login` group of the [rate limits](../platform/rate-limits.md), shared with `POST /setup/owner`, allows 60 requests per 15 minutes per address, failed or not.
- A successful login resets the email's counter. Email counters use a SHA-256 of the email as key: no personal data in key names.
- Unknown email, wrong password and disabled user all answer the same `401 Invalid email or password` after the same amount of hashing work, so emails cannot be discovered.
- `request.ip` is the client address. Behind the admin server (and any reverse proxy) it comes from `X-Forwarded-For` only through the proxies listed in `TRUST_PROXY` ([Configuration](../platform/configuration.md#trust_proxy)); a header from any other peer is ignored. Without the list every staff member would share the admin server's address and 20 typos network-wide would lock everyone out. The admin appends the address it received the request from to the header. In development every client is loopback, so all resolve to `::1`; production must list the addresses of the admin server and the reverse proxy.

## Creating users

The owner and admins manage staff through [`/staff`](roles.md#staff-api) (screens: [Manage staff](../admin-ui/guides/staff.md)).

### The first owner

A new installation has nobody who could add staff. Whoever has access to the server makes a **setup code** and gives it to the owner, who opens the admin and creates their own account with it ([guide](../platform/guides/owner-first-setup.md)):

```bash
pnpm --filter @flower/api setup:code
# Setup code (works once, for 24 hours): …
```

- The code is 16 random bytes. Redis keeps only its SHA-256, under `setup-code`, for 24 hours. A new code replaces the old one. The command prints it; it is never logged.
- `POST /setup/owner` works only while no user has the role `owner`. An advisory lock makes simultaneous requests wait for each other, so two of them never make two owners. The code is checked before the costly password hash.
- After success the code is deleted, and the answer is a session: the owner is signed in at once.
- Once an owner exists, the command refuses to make a code.

### From the command line

For scripts:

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
