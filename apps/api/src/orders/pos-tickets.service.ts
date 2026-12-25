import { ConflictException, Injectable } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service.js';
import type { Database, Transaction } from '../database/database.module.js';
import {
  discountAdjustments,
  discountShare,
  feeAdjustments,
  type ManualDiscount,
  manualDiscountTotal,
  promotionWithoutFees,
  type TicketLine,
} from '../pricing/manual-adjustments.js';
import type { AdjustmentInput } from '../pricing/price-calculation.js';
import {
  PriceCalculator,
  type Quote,
} from '../pricing/price-calculator.service.js';
import type { PromotionReason } from '../pricing/promotion-engine.js';
import {
  type PromotionCheck,
  Promotions,
} from '../pricing/promotions.service.js';

/** A custom bouquet of a counter ticket (POS-04). */
export interface PosBouquetInput {
  name: string;
  qty: number;
  components: readonly { variantId: string; qty: number }[];
  /** The florist's work on one bouquet, `> 0` (POS-06). */
  fee?: bigint | null;
  discount?: ManualDiscount | null;
}

/** What the cashier put on a ticket. A code excludes manual discounts (the contract checks). */
export interface PosTicketInput {
  locationId: string;
  lines: readonly {
    variantId: string;
    qty: number;
    discount?: ManualDiscount | null;
  }[];
  bouquets: readonly PosBouquetInput[];
  /** Off the whole ticket, after the discounts of the lines. */
  discount?: ManualDiscount | null;
  couponCode?: string | null;
}

/** Why a code gives nothing at the counter: `no_discount` applies but takes nothing off the goods. */
export type PosCouponReason = PromotionReason | 'no_discount';

/** A priced ticket: the numbers of the quote and, unchanged, of the sale. */
export interface PosTicket {
  input: PosTicketInput;
  /** Lines first, then bouquets, in ticket order. */
  quote: Quote<string | null>;
  /** Selling price of every variant of the ticket, components included. */
  unitPrices: ReadonlyMap<string, bigint>;
  /** The code of the ticket; `reason` is null when it gives a discount. */
  coupon: { code: string; reason: PosCouponReason | null } | null;
  /** The promotion behind a code that gives a discount. */
  promotion: PromotionCheck | null;
  /** What the manual discounts take off, `>= 0`. */
  discountTotal: bigint;
  /** The share of the ticket they take off, whole percent. */
  discountPercent: number;
}

/** The line key of the bouquet at `index` of the ticket. */
export const bouquetKey = (index: number) => `bouquet:${index}`;

/**
 * Prices counter tickets (POS-06). The quote on the screen and the sale go
 * through the same `price`, so they cannot differ.
 */
@Injectable()
export class PosTickets {
  constructor(
    private readonly catalog: CatalogService,
    private readonly pricing: PriceCalculator,
    private readonly promotions: Promotions,
  ) {}

  /**
   * `409` naming the variants that are not sold at the counter. A code that
   * does not apply is not an error here: it is reported in `coupon` and gives
   * no discount. `lockPromotion` (the sale) locks the promotion until the
   * transaction `db` ends, so its last use cannot be taken twice.
   */
  async price(
    db: Database | Transaction,
    input: PosTicketInput,
  ): Promise<PosTicket>;
  async price(
    db: Transaction,
    input: PosTicketInput,
    options: { lockPromotion: true },
  ): Promise<PosTicket>;
  async price(
    db: Database | Transaction,
    input: PosTicketInput,
    options?: { lockPromotion: true },
  ): Promise<PosTicket> {
    const unitPrices = await this.unitPrices(db, input);
    const lines: TicketLine[] = [
      ...input.lines.map((l) => ({
        key: l.variantId,
        variantId: l.variantId,
        qty: l.qty,
        unitPrice: unitPrices.get(l.variantId)!,
        discount: l.discount,
      })),
      ...input.bouquets.map((b, index) => ({
        key: bouquetKey(index),
        variantId: null,
        qty: b.qty,
        unitPrice: b.components.reduce(
          (sum, c) => sum + unitPrices.get(c.variantId)! * BigInt(c.qty),
          0n,
        ),
        fee: b.fee,
        discount: b.discount,
      })),
    ];
    // The breakdown carries its lines on: keep them free of ticket fields.
    const priced = lines.map(({ key, variantId, qty, unitPrice }) => ({
      key,
      variantId,
      qty,
      unitPrice,
    }));

    let coupon: PosTicket['coupon'] = null;
    let promotion: PromotionCheck | null = null;
    let off: AdjustmentInput[];
    if (input.couponCode) {
      const checked = await this.checkCode(
        db,
        input.couponCode,
        { locationId: input.locationId, lines: priced },
        options?.lockPromotion ?? false,
      );
      coupon = { code: checked.code, reason: checked.reason };
      promotion = checked.promotion;
      off = checked.adjustments;
    } else {
      off = discountAdjustments(lines, input.discount ?? null);
    }
    const quote = {
      ...this.pricing.calculate<string | null>(priced, [
        ...feeAdjustments(lines),
        ...off,
      ]),
      unpriced: [],
    };
    const discountTotal = manualDiscountTotal(quote);
    return {
      input,
      quote,
      unitPrices,
      coupon,
      promotion,
      discountTotal,
      discountPercent: discountShare(lines, discountTotal),
    };
  }

  /** One price per variant, read once: plain lines and components agree. */
  private async unitPrices(
    db: Database | Transaction,
    input: PosTicketInput,
  ): Promise<Map<string, bigint>> {
    const componentIds = input.bouquets.flatMap((b) =>
      b.components.map((c) => c.variantId),
    );
    const ids = [
      ...new Set([...input.lines.map((l) => l.variantId), ...componentIds]),
    ];
    const visible = await this.catalog.storefrontVisible(ids, db);
    const unit = await this.pricing.quote(
      {
        lines: ids
          .filter((id) => visible.has(id))
          .map((id) => ({ key: id, variantId: id, qty: 1 })),
      },
      db,
    );
    const recipes = await this.catalog.kitRecipes(componentIds, db);
    const kitComponents = [...new Set(componentIds)].filter(
      (id) => recipes.get(id)?.kitType !== 'none',
    );
    const refused = [
      ...new Set([
        ...ids.filter((id) => !visible.has(id)),
        ...unit.unpriced,
        ...kitComponents.filter((id) => visible.has(id)),
      ]),
    ];
    if (refused.length) {
      throw new ConflictException(
        `Not for sale at the counter (not sellable, without a price, or a kit inside a bouquet): ${refused.join(', ')}`,
      );
    }
    return new Map(unit.lines.map((l) => [l.key, l.unitPrice]));
  }

  private async checkCode(
    db: Database | Transaction,
    raw: string,
    ctx: Parameters<Promotions['evaluate']>[2],
    lock: boolean,
  ): Promise<{
    code: string;
    reason: PosCouponReason | null;
    promotion: PromotionCheck | null;
    adjustments: AdjustmentInput[];
  }> {
    const refuse = (code: string, reason: PosCouponReason) => ({
      code,
      reason,
      promotion: null,
      adjustments: [],
    });
    const found = await this.promotions.findCode(raw, db);
    if (!found) return refuse(this.promotions.normalizeCode(raw), 'not_found');
    const check = lock
      ? await this.promotions.evaluateForCheckout(
          db as Transaction,
          found.id,
          ctx,
        )
      : await this.promotions.evaluate(db, found.id, ctx);
    if (!check) return refuse(found.code, 'not_found');
    if (!check.evaluation.applicable) {
      return refuse(check.code, check.evaluation.reason);
    }
    // Free delivery means nothing at the counter, and a small percent can
    // round to zero: such a code is not used up on this sale.
    const adjustments = promotionWithoutFees(
      ctx.lines,
      check.evaluation.adjustments,
    );
    if (!adjustments.length) return refuse(check.code, 'no_discount');
    return { code: check.code, reason: null, promotion: check, adjustments };
  }
}
