import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  couponCodes,
  promotionActions,
  promotionRedemptions,
  promotionRules,
  promotions,
} from './pricing.schema.js';
import {
  evaluatePromotion,
  type PromotionDefinition,
  type PromotionEvaluation,
  type PromotionLine,
} from './promotion-engine.js';
import { parseStoredAction, parseStoredRule } from './promotions.contract.js';

/** What the cart and the order need about the customer's code. */
export interface PromotionCheck {
  promotionId: string;
  couponCodeId: string;
  /** Normalized; also the adjustment label. */
  code: string;
  evaluation: PromotionEvaluation;
}

/** A priced cart line as the promotion sees it. */
export interface PromotionLineInput {
  key: string;
  /** `null` for a custom bouquet of the counter (POS-04): no product or category rule matches it. */
  variantId: string | null;
  qty: number;
  unitPrice: bigint;
}

export interface PromotionContextInput {
  locationId: string | null;
  lines: readonly PromotionLineInput[];
}

/** Coupon codes and promotions at runtime (PRI-02): evaluation, redemption, release. */
@Injectable()
export class Promotions {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
  ) {}

  /** The form a code is stored and compared in. */
  normalizeCode(raw: string): string {
    return raw.trim().toUpperCase();
  }

  /** The code row behind what the customer typed; null when unknown. */
  async findCode(
    raw: string,
    db: Database | Transaction = this.db,
  ): Promise<{ id: string; promotionId: string; code: string } | null> {
    const [row] = await db
      .select({
        id: couponCodes.id,
        promotionId: couponCodes.promotionId,
        code: couponCodes.code,
      })
      .from(couponCodes)
      .where(eq(couponCodes.code, this.normalizeCode(raw)));
    return row ?? null;
  }

  /**
   * Evaluates the code on the given lines without locking (cart view and
   * `PUT /cart/coupon`). Null when the code row is gone.
   */
  evaluate(
    db: Database | Transaction,
    couponCodeId: string,
    ctx: PromotionContextInput,
  ): Promise<PromotionCheck | null> {
    return this.load(db, couponCodeId, false, ctx);
  }

  /**
   * Like `evaluate`, but locks the promotion row `FOR UPDATE` before
   * counting redemptions; the lock lasts until the order transaction ends,
   * so two checkouts cannot both take the last use.
   */
  evaluateForCheckout(
    tx: Transaction,
    couponCodeId: string,
    ctx: PromotionContextInput,
  ): Promise<PromotionCheck | null> {
    return this.load(tx, couponCodeId, true, ctx);
  }

  /** Records the use of the promotion by the order. */
  async redeem(
    tx: Transaction,
    input: { promotionId: string; couponCodeId: string; orderId: string },
  ): Promise<void> {
    await tx.insert(promotionRedemptions).values(input);
  }

  /** Frees the order's use (cancelled or expired order); the row stays. */
  async release(tx: Transaction, orderId: string): Promise<void> {
    await tx
      .update(promotionRedemptions)
      .set({ releasedAt: sql`now()` })
      .where(
        and(
          eq(promotionRedemptions.orderId, orderId),
          isNull(promotionRedemptions.releasedAt),
        ),
      );
  }

  private async load(
    db: Database | Transaction,
    couponCodeId: string,
    lock: boolean,
    ctx: PromotionContextInput,
  ): Promise<PromotionCheck | null> {
    // Sequential on purpose: `db` may be one transaction's connection.
    const [code] = await db
      .select({
        id: couponCodes.id,
        promotionId: couponCodes.promotionId,
        code: couponCodes.code,
        usageLimit: couponCodes.usageLimit,
      })
      .from(couponCodes)
      .where(eq(couponCodes.id, couponCodeId));
    if (!code) return null;

    // The lock goes before the usage count (see evaluateForCheckout).
    const promotionQuery = db
      .select()
      .from(promotions)
      .where(eq(promotions.id, code.promotionId));
    const [promotion] = lock
      ? await promotionQuery.for('update')
      : await promotionQuery;
    if (!promotion) return null;

    const ruleRows = await db
      .select({ type: promotionRules.type, config: promotionRules.config })
      .from(promotionRules)
      .where(eq(promotionRules.promotionId, promotion.id));
    const actionRows = await db
      .select({ type: promotionActions.type, config: promotionActions.config })
      .from(promotionActions)
      .where(eq(promotionActions.promotionId, promotion.id));
    const rules = ruleRows.map((r) => parseStoredRule(r.type, r.config));
    const actions = actionRows.map((a) => parseStoredAction(a.type, a.config));

    const [usage] = await db
      .select({
        promotion: sql<number>`count(*)::int`,
        code: sql<number>`(count(*) filter (where ${promotionRedemptions.couponCodeId} = ${code.id}))::int`,
      })
      .from(promotionRedemptions)
      .where(
        and(
          eq(promotionRedemptions.promotionId, promotion.id),
          isNull(promotionRedemptions.releasedAt),
        ),
      );

    const variantIds = ctx.lines.flatMap((l) => l.variantId ?? []);
    const summaries = await this.catalog.variantSummaries(variantIds, db);
    const taxonIds = rules.flatMap((r) =>
      r.type === 'taxon' ? r.taxonIds : [],
    );
    const inTaxons = taxonIds.length
      ? await this.catalog.variantsInTaxons(variantIds, taxonIds, db)
      : new Map<string, Set<string>>();
    const lines: PromotionLine[] = ctx.lines.map((l) => ({
      key: l.key,
      productId: summaries.get(l.variantId ?? '')?.productId ?? '',
      qty: l.qty,
      unitPrice: l.unitPrice,
      matchedTaxonIds: inTaxons.get(l.variantId ?? '') ?? new Set<string>(),
    }));

    const definition: PromotionDefinition = {
      id: promotion.id,
      active: promotion.active,
      startsAt: promotion.startsAt,
      expiresAt: promotion.expiresAt,
      usageLimit: promotion.usageLimit,
      rules,
      actions,
    };
    const evaluation = evaluatePromotion(
      definition,
      { id: code.id, code: code.code, usageLimit: code.usageLimit },
      {
        now: new Date(),
        locationId: ctx.locationId,
        lines,
        usage: { promotion: usage?.promotion ?? 0, code: usage?.code ?? 0 },
      },
    );
    return {
      promotionId: promotion.id,
      couponCodeId: code.id,
      code: code.code,
      evaluation,
    };
  }
}
