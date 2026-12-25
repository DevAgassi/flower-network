---
title: Architecture decisions
module: architecture
kind: reference
audience: [developer]
---

# Architecture decisions

An ADR (Architecture Decision Record) is one short file for one decision: its context, the decision, its consequences and a status. Template: [adr.md](../_templates/adr.md). The big picture is in [Architecture](../architecture.md).

## Statuses

| Status       | Meaning                                          |
| ------------ | ------------------------------------------------ |
| `proposed`   | The question is open; there may be a default     |
| `accepted`   | Decided and in force                             |
| `superseded` | Replaced by a newer ADR, linked from the old one |
| `dropped`    | Abandoned without a replacement                  |

## The rule

A decision changes: write a **new ADR** with status `accepted`, and mark the old one `superseded` with a link to the new one. Never rewrite an accepted ADR to say something else. A design changes (not a decision): update the module's reference doc.

IDs keep their numbers (`ADR-14` in prose); file names are zero-padded so they sort (`ADR-014-admin-app.md`).

## Index

| ID                                                     | Title                                           | Status   | Date       | Feature                                                                 |
| ------------------------------------------------------ | ----------------------------------------------- | -------- | ---------- | ----------------------------------------------------------------------- |
| [ADR-1](ADR-001-orm-drizzle.md)                        | ORM: Drizzle                                    | accepted | 2026-11-15 | PLT-03                                                                  |
| [ADR-2](ADR-002-one-location-per-order.md)             | One shipment location per order                 | accepted | 2026-11-30 | FUL-01                                                                  |
| [ADR-3](ADR-003-guest-orders-and-customer-accounts.md) | Guest orders and optional customer accounts     | accepted | 2026-12-04 | IAM-03 ([#67](https://github.com/DevAgassi/flower-network/issues/67))   |
| [ADR-4](ADR-004-payment-providers.md)                  | Payment providers side by side                  | accepted | 2026-12-04 | PAY-02 ([#64](https://github.com/DevAgassi/flower-network/issues/64))   |
| [ADR-5](ADR-005-notification-channels.md)              | Notification channels                           | accepted | 2026-12-04 | NTF-01 ([#65](https://github.com/DevAgassi/flower-network/issues/65))   |
| [ADR-6](ADR-006-pickup-hold.md)                        | Pickup hold per location                        | accepted | 2026-12-03 | ORD-03 ([#62](https://github.com/DevAgassi/flower-network/issues/62))   |
| [ADR-7](ADR-007-deployment-target.md)                  | Deployment target                               | accepted | 2026-12-23 | PLT-10 ([#81](https://github.com/DevAgassi/flower-network/issues/81))   |
| [ADR-8](ADR-008-delivery-zones.md)                     | Delivery zones as radius bands                  | accepted | 2026-11-30 | FUL-02 ([#57](https://github.com/DevAgassi/flower-network/issues/57))   |
| [ADR-9](ADR-009-cart-module.md)                        | Cart is a separate module in PostgreSQL         | accepted | 2026-11-15 | CRT-01 ([#54](https://github.com/DevAgassi/flower-network/issues/54))   |
| [ADR-10](ADR-010-monorepo.md)                          | Monorepo on pnpm and Turborepo                  | accepted | 2026-11-15 | PLT-02                                                                  |
| [ADR-11](ADR-011-rustfs-local-s3.md)                   | RustFS instead of MinIO for local S3            | accepted | 2026-11-15 | PLT-01                                                                  |
| [ADR-12](ADR-012-transactional-outbox.md)              | Transactional outbox with `@nestjs/outbox`      | accepted | 2026-11-15 | PLT-04                                                                  |
| [ADR-13](ADR-013-content-translations.md)              | Content translations in separate tables         | accepted | 2026-11-30 | PLT-16 ([#113](https://github.com/DevAgassi/flower-network/issues/113)) |
| [ADR-14](ADR-014-admin-app.md)                         | The admin is a separate app                     | accepted | 2026-11-21 | ADM-01                                                                  |
| [ADR-15](ADR-015-phone-messages.md)                    | Phone messages through TurboSMS                 | accepted | 2026-12-22 | NTF-03 ([#182](https://github.com/DevAgassi/flower-network/issues/182)) |
| [ADR-16](ADR-016-phone-sign-in.md)                     | Customer sign-in by phone                       | accepted | 2026-12-22 | IAM-05 ([#183](https://github.com/DevAgassi/flower-network/issues/183)) |
| [ADR-17](ADR-017-second-contact.md)                    | Second contact and joining accounts             | accepted | 2026-12-22 | IAM-09 ([#236](https://github.com/DevAgassi/flower-network/issues/236)) |
| [ADR-18](ADR-018-docs-editing.md)                      | Editing documentation through pull requests     | accepted | 2026-12-23 | ADM-05 ([#114](https://github.com/DevAgassi/flower-network/issues/114)) |
| [ADR-19](ADR-019-content-page-languages.md)            | A content page has a whole version per language | accepted | 2026-12-25 | CNT-01 ([#267](https://github.com/DevAgassi/flower-network/issues/267)) |
