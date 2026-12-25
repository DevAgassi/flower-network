---
title: Discounts, fees and promo codes
module: pos
kind: reference
audience: [developer]
---

# Discounts, fees and promo codes

What a florist may change in the price of a [counter sale](quick-sale.md), who has to allow it, and what is stored (POS-06, [#278](https://github.com/DevAgassi/flower-network/issues/278)). Staff steps: [Sell at the counter](guides/quick-sale.md#give-a-discount).

## Flow

```mermaid
sequenceDiagram
  participant UI as /pos (admin)
  participant M as Manager
  participant API as API (pos)
  participant DB as PostgreSQL

  UI->>API: POST /pos/quote with the ticket
  API-->>UI: totals, discountPercent, approvalRequired
  M->>API: POST /pos/discount-approvals with own email and password
  API->>DB: approval for this cashier, store and percent, 10 minutes
  API-->>UI: approval id
  UI->>API: POST /pos/sales with the same ticket, expectedTotal, approvalId
  API->>DB: order, adjustments with reason and approver, approval used
  API-->>UI: the sale
```

The screen never computes a discount. The quote and the sale both go through [`PosTickets.price`](../../../apps/api/src/orders/pos-tickets.service.ts), so they cannot differ, and the sale still compares its total with `expectedTotal`. A ticket at catalog prices needs no quote.

## Rules

- **Discount:** on a line, on a bouquet or on the whole ticket: a whole percent (1 to 100) or an amount off the whole line or ticket. The reason is `regular_customer`, `quality`, `apology` or `other`; `other` needs a note.
- **Florist fee:** an amount per custom bouquet, a charge on its line. The unit price stays the sum of the components.
- **Bases:** a line percent is taken from the line with its fee, the ticket percent from the lines after their own discounts. A percent rounds half up. A discount larger than its base takes it to 0.
- **Zero:** a ticket of 0 is refused (`409 pos_total_zero`): there is no payment and no receipt to make. Giving goods away is a [write-off](../inventory/write-offs.md).
- **After the sale** they are ordinary adjustments: refunds, returns and [fiscal receipts](../fiscal/README.md) work with what was paid.

The pure part is [`manual-adjustments.ts`](../../../apps/api/src/pricing/manual-adjustments.ts).

### Promo code

The codes, rules and usage limits are those of the site ([Promotions](../pricing/promotions.md)).

- A code and a manual discount do not go together on one ticket (`400`). A code and a florist fee do, and the code never discounts the fee.
- The quote does not fail on a code that gives nothing: `coupon.reason` says why, a promotion reason or `no_discount` (for example a free delivery code). The sale refuses it with `409 COUPON_NOT_APPLICABLE`, so the customer hears it before paying.
- The sale locks the promotion, so the last use cannot go to the counter and to the site at once.

## Limit and approval

`settings.pos_discount_limit_percent` ([Network settings](../platform/settings.md)) is the largest share of a ticket staff may take off without a manager. The share is all manual discounts together against the goods with the fees, rounded up to a whole percent. A promo code does not count.

- A user with `pos:discount_any` (owner, admin) has no limit. Above it they are stored as the approver of their own sale.
- Anyone else needs an approval. [`DiscountApprovals`](../../../apps/api/src/pos/discount-approvals.service.ts) checks the manager's email and password with the attempt limits of the [sign-in](../identity/sessions.md) and opens no session. The manager needs `pos:discount_any` and access to the store.
- An approval is for one cashier, one store, one sale and at most its percent, and lives 10 minutes. It is used in the transaction of the sale, so a refused sale does not burn it.
- A repeat of a sale with the same key returns the first sale before any of these checks.

Lock order of a sale: sale key, cash shift, promotion, approval, stock rows.

## API

Tag `pos`, permission `pos:sell`.

| Method | Path                      | What                                                                                                                                                                                                                                                               |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST` | `/pos/quote`              | the ticket of `POST /pos/sales` without its payment → `200` totals per line and bouquet, `itemTotal`, `feeTotal`, `discountTotal`, `promoTotal`, `total`, `coupon`, `discountPercent`, `limitPercent`, `approvalRequired`; writes nothing and does not check stock |
| `POST` | `/pos/discount-approvals` | `{ locationId, email, password, percent }` → `201 { id, approvedBy, maxPercent, expiresAt }`; `403 approver_not_recognized` (wrong email or password; never `401`, which would sign the cashier out), `403 approver_not_allowed`, `429` too many attempts          |
| `POST` | `/pos/sales`              | takes `discount`, `fee`, `couponCode`, `approvalId`; adds `403 discount_over_limit` (with `discountPercent` and `limitPercent`; also for a used, expired or foreign approval), `409 COUPON_NOT_APPLICABLE`, `409 pos_total_zero`                                   |

## Data

- `order_adjustments` of source `manual` carry `reason`, `note`, `approved_by` and `limit_percent`, the limit at the moment of the sale, so a later change of the setting does not make old sales wrong. CHECKs keep them consistent: a fee is a charge on a line, any other reason is a discount.
- `pos_discount_approvals`: store, cashier, approver, percent, expiry and the order that used it (unique). Rows are kept as an audit record.
- The staff order view shows the reason, the note and the name of the approver. Customer views do not.

`pnpm db:verify` checks `pos_discounts_within_limit` and `pos_discount_approvals_match_sale` ([Seed invariants](../platform/seed-invariants.md)).

## Admin

The quote is asked again after every change of the ticket ([`pos/index.tsx`](../../../apps/admin/src/routes/_app/_authed/pos/index.tsx), logic in [`discount.ts`](../../../apps/admin/src/pos/discount.ts) and [`ticket.ts`](../../../apps/admin/src/pos/ticket.ts)). While the answer of a sale is lost, the ticket and its quote stay as they were sent: a new quote could refuse a code that this very sale has used up, and the cashier could not repeat it. The manager's password lives only in the dialog.

## Decisions

- **The limit is per ticket, not per line.** A wilted rose may go at half price inside a larger ticket; what matters is how much money leaves the store.
- **Approval in the database, not in Redis:** it is used in the transaction of the sale and stays as a record.
- **The manager's password, not a PIN:** a PIN is a second secret to issue, reset and protect. It can come later behind the same endpoint.

## Not done yet

- A discount on an order handed over at the counter or on any order already placed.
- Loyalty programs and automatic discounts without a code.
- A report of discounts by florist (the data is stored).
- PIN codes of managers.
