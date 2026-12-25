---
title: Roles, permissions and locations
module: identity
kind: reference
audience: [developer]
---

# Roles, permissions and locations

Every staff user has one **role**. A role gives a set of **permissions**; routes require permissions, never roles. Florists and couriers are also bound to **locations** and may work only there. Issue: [#32](https://github.com/DevAgassi/flower-network/issues/32).

## Roles

| Role      | Who                                                        | Locations              |
| --------- | ---------------------------------------------------------- | ---------------------- |
| `owner`   | Owner of the network; can do everything, manages admins    | all                    |
| `admin`   | Runs the network day to day; manages florists and couriers | all                    |
| `florist` | Works at a shop: sales, bouquets, stock operations         | from `staff_locations` |
| `courier` | Delivers orders                                            | from `staff_locations` |

Stored as `users.role` (`staff_role` enum). Customers are not staff and have no role here: they order as guests with a phone number or use an optional account that signs in by an email link ([Customers](../customers/README.md), ADR-3).

## Permission matrix

Defined in one place, [`permissions.ts`](../../../apps/api/src/identity/permissions.ts):

| Permission                 | owner | admin                          | florist | courier |
| -------------------------- | ----- | ------------------------------ | ------- | ------- |
| `staff:read`               | ✓     | ✓                              | –       | –       |
| `staff:manage`             | ✓     | ✓ (florists and couriers only) | –       | –       |
| `locations:manage`         | ✓     | ✓                              | –       | –       |
| `catalog:manage`           | ✓     | ✓                              | –       | –       |
| `content:manage`           | ✓     | ✓                              | –       | –       |
| `promotions:manage`        | ✓     | ✓                              | –       | –       |
| `inventory:read`           | ✓     | ✓                              | ✓       | –       |
| `inventory:costs`          | ✓     | ✓                              | –       | –       |
| `inventory:write_off`      | ✓     | ✓                              | ✓       | –       |
| `inventory:assemble`       | ✓     | ✓                              | ✓       | –       |
| `inventory:transfer`       | ✓     | ✓                              | ✓       | –       |
| `inventory:transfer_close` | ✓     | ✓                              | –       | –       |
| `inventory:count`          | ✓     | ✓                              | ✓       | –       |
| `procurement:read`         | ✓     | ✓                              | –       | –       |
| `procurement:manage`       | ✓     | ✓                              | –       | –       |
| `orders:read`              | ✓     | ✓                              | ✓       | –       |
| `orders:fulfil`            | ✓     | ✓                              | ✓       | –       |
| `orders:cancel`            | ✓     | ✓                              | –       | –       |
| `orders:return`            | ✓     | ✓                              | ✓       | –       |
| `pos:sell`                 | ✓     | ✓                              | ✓       | –       |
| `pos:discount_any`         | ✓     | ✓                              | –       | –       |
| `pos:shifts`               | ✓     | ✓                              | ✓       | –       |
| `payments:refund`          | ✓     | ✓                              | –       | –       |
| `fiscal:read`              | ✓     | ✓                              | ✓       | –       |
| `analytics:read`           | ✓     | ✓                              | –       | –       |
| `customers:read`           | ✓     | ✓                              | –       | –       |
| `docs:edit`                | ✓     | ✓                              | –       | –       |
| `monitoring:read`          | ✓     | –                              | –       | –       |

`procurement:*` covers suppliers and [goods receipts](../procurement/goods-receipts.md). Receipts show purchase prices, so florists have no access. `inventory:write_off` lets a florist draft, post and cancel [write-offs](../inventory/write-offs.md) at their own locations; costs stay hidden without `inventory:costs`. `inventory:assemble` lets a florist draft, post and cancel [bouquet assemblies](../inventory/assemblies.md) at their own locations; costs stay hidden without `inventory:costs`. `inventory:transfer` lets a florist draft, ship, receive and cancel [stock transfers](../inventory/transfers.md): sender-side actions need access to the sending location, receiving needs access to the receiving one. `inventory:transfer_close` (owner, admin) closes a transfer after its loss was reviewed. `inventory:count` lets a florist draft, post and cancel [stock counts](../inventory/counts.md) at their own locations; the shortage and surplus costs stay hidden without `inventory:costs`. `orders:read` lets staff read [orders](../orders/orders.md) of their own locations (contact included); line costs stay hidden without `inventory:costs`. `orders:fulfil` lets a florist move an order of their own locations through its [states](../orders/order-states.md#states) (confirm, assemble, ready, dispatch, complete); `orders:cancel` (owner, admin) cancels one, because a cancellation hurts the customer and, once payments exist, starts a refund. `orders:return` lets staff authorize, change, receive and cancel [returns](../orders/returns.md) of their own locations (a florist does the counter work; the courier brings the goods to a florist); costs stay hidden without `inventory:costs`. `pos:sell` lets staff ring up counter sales (the POS quick sale, `POST /pos/sales`) and search the products of a store they work at; a florist sells only at their own locations. `pos:shifts` lets staff open and close the [cash shift](../pos/cash-shifts.md) of a store, record cash in and out and read shifts and their operations; a florist works only with the shifts of their own locations. `payments:refund` (owner, admin) creates and resolves [refunds](../payments/refunds.md): money goes out of the business, while a florist only receives the returns; reading refunds needs `orders:read`. `fiscal:read` lets staff read the [fiscal documents](../fiscal/README.md) of the counter; a florist sees only those of their own locations. `analytics:read` (owner, admin) opens the [owner dashboard](../analytics/README.md#read-api), limited to the stores of the user. `customers:read` (owner, admin) opens the [customer accounts](../customers/README.md#staff-read-api-and-admin-screen) list and profile: it is the personal data of the whole network, while a florist sees only the order contacts of their own stores. `docs:edit` (owner, admin) lets staff [propose changes](../../apps/admin.md#editing-documents) to the documents they may read; the admin server checks it, no API route uses it. `monitoring:read` (owner) opens the [monitoring page](../platform/observability.md#monitoring-page): it names internal services and the recipients of local mail.

The owner always has every permission.

### Adding a permission

When a module needs one (e.g. `payments:refund`):

1. Add it to `PERMISSIONS` as `<area>:<action>`.
2. Add it to the roles that get it in `ROLE_PERMISSIONS`.
3. Protect the route with `@RequirePermission('payments:refund')`.
4. Add a row to the matrix above and to the role guides of that module.

`Permission` is a union type, so a misspelt permission does not compile.

## Protecting a route

```ts
@Get()
@RequirePermission('staff:read')   // 403 for roles without it
list() { … }
```

`@RequirePermission()` also adds `@ApiBearerAuth()`, the `401` and `403` responses and `x-required-permission` to `openapi.json`; `openapi.spec.ts` checks that every such operation documents `403`. A route without it only needs a session.

The guard reads the role and locations from the database on every request, so a role change, a new location or disabling applies to the very next request — no re-login.

## Location scope

`request.user.locations` (from `@CurrentUser()`) is `'all'` for owner and admin, or the location ids of a florist or courier. Anything that belongs to a location (stock, cash shift, shipment) is checked with [`location-scope.ts`](../../../apps/api/src/identity/location-scope.ts):

```ts
assertLocationAccess(user, stock.locationId); // 403 "No access to this location"
if (user.locations !== 'all')
  query.where(inArray(t.locationId, [...user.locations]));
```

A florist with no locations yet sees nothing location-bound. `staff_locations.location_id` references [`locations`](../locations/locations.md) with a foreign key.

## Staff API

| Endpoint                   | Permission     | Response                                                        |
| -------------------------- | -------------- | --------------------------------------------------------------- |
| `GET /staff`               | `staff:read`   | `200 StaffMember[]`                                             |
| `GET /staff/:id`           | `staff:read`   | `200 StaffMember`, `404`                                        |
| `POST /staff`              | `staff:manage` | `201 { member, password }`, `409` email taken                   |
| `PATCH /staff/:id`         | `staff:manage` | `200 StaffMember`, `404`, `409` last owner                      |
| `POST /staff/:id/password` | `staff:manage` | `200 { password }`; all sessions of that user end               |
| `GET /auth/me`             | session        | `200 { id, email, name, role, permissions, locations, locale }` |
| `PATCH /auth/me`           | session        | `200` same shape; own `locale` only                             |

Passwords are generated (16 URL-safe characters) and returned once; nobody chooses another user's password.

### Rules

- An admin creates, changes, disables and resets passwords only of florists and couriers; the owner manages everyone.
- Nobody changes their own role or status, or resets their own password through `/staff`.
- `locationIds` are only for florists and couriers (`400` otherwise) and must be existing, active locations (`400` for unknown or archived ones, checked by `LocationsService.assertActive`); a user moved to owner or admin loses their bindings.
- There is always at least one active owner. All active owners are locked in id order before the change, so two owners demoting each other at the same time end with one owner and a `409` for the second request.
- Changes are logged with user ids only (who changed whom, which fields).
