---
title: Suppliers
module: procurement
kind: reference
audience: [developer]
---

# Suppliers

Issue: [#40](https://github.com/DevAgassi/flower-network/issues/40).

## Data

**`suppliers`** — `id` (UUIDv7), `name`, `status` (`active` / `archived`), `tax_id`, `contact_name`, `phone`, `email`, `address`, `note`, `created_at`, `updated_at`. Everything except `name` and `status` is optional.

The database enforces:

- `name` is unique, case-insensitive (unique index on `lower(name)`);
- `tax_id` is unique when present (partial unique index) and has 8 digits (EDRPOU, a company) or 10 digits (RNOKPP, a sole proprietor).

## Rules

- **Never deleted.** Goods receipts (PRC-02) will reference a supplier, so there is no delete. `status: archived` hides it from the default list and, later, from new receipts; existing references stay valid. `status: active` restores it.
- **Duplicates give `409`.** The service checks the name and the tax id first, then the unique indexes catch a race between two requests; both paths return `409`.
- `PATCH` with `null` clears an optional field; an empty body is `400`.
- Text fields are trimmed; empty strings are rejected.

## API

| Endpoint               | Permission           | Response                                    |
| ---------------------- | -------------------- | ------------------------------------------- |
| `GET /suppliers`       | `procurement:read`   | `200 SupplierPage`; `400`                   |
| `GET /suppliers/:id`   | `procurement:read`   | `200 Supplier`; `400`, `404`                |
| `POST /suppliers`      | `procurement:manage` | `201 Supplier`; `400`, `409` name or tax id |
| `PATCH /suppliers/:id` | `procurement:manage` | `200 Supplier`; `400`, `404`, `409`         |

Owner and admin hold both permissions ([roles](../identity/roles.md#permission-matrix)).

- **List:** cursor pagination, newest first ([API contract](../platform/api-contract.md#pagination)); `limit` and `cursor` as usual.
- `q` searches names and tax ids (case-insensitive, substring).
- `includeArchived=true` also returns archived suppliers; the default hides them.

```json
{
  "name": "Example Flowers Ltd",
  "taxId": "12345678",
  "contactName": "Jane Doe",
  "phone": "+380 44 123 45 67",
  "email": "orders@example.com"
}
```

## Personal data

Contact name, phone and email are personal data. They are never written to logs: the service logs the supplier id and the names of the changed fields only.

`phone` and `email` use the shared `phoneSchema` and `emailSchema` from [`contact.contract.ts`](../../../apps/api/src/openapi/contact.contract.ts), which other modules reuse. The email is trimmed before the format check.

## Not done yet

- Goods receipts and unit cost: PRC-02 ([#43](https://github.com/DevAgassi/flower-network/issues/43)).
- Admin screens: ADM-03 ([#50](https://github.com/DevAgassi/flower-network/issues/50)).
