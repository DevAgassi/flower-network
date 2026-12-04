import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import {
  couponCodes,
  promotionActions,
  promotionRedemptions,
  promotionRules,
  promotions,
} from './pricing.schema.js';
import {
  actionConfig,
  COUPON_CODE_TAKEN,
  type CouponCodeDto,
  type CreateCodesRequest,
  type PromotionDto,
  type PromotionInput,
  type PromotionSummaryDto,
  ruleConfig,
} from './promotions.contract.js';

/** Letters and digits without the look-alikes `0 O 1 I`. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RANDOM_LENGTH = 10;
/** Rounds of generating the codes a batch still lacks after collisions. */
const BATCH_ROUNDS = 5;

// A single-table select renders its columns without the table name, so inside
// a correlated subquery `${promotions.id}` would bind to the inner table's id.
const PROMOTION_ID = sql.raw('"promotions"."id"');
const COUPON_CODE_ID = sql.raw('"coupon_codes"."id"');
const usageCountSql = sql<number>`(select count(*)::int from ${promotionRedemptions} where ${promotionRedemptions.promotionId} = ${PROMOTION_ID} and ${promotionRedemptions.releasedAt} is null)`;
const codeCountSql = sql<number>`(select count(*)::int from ${couponCodes} where ${couponCodes.promotionId} = ${PROMOTION_ID})`;

/** Staff management of promotions and their coupon codes (PRI-02). */
@Injectable()
export class PromotionsAdmin implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly locations: LocationsService,
    private readonly moneySources: MoneySourceRegistry,
  ) {}

  onModuleInit(): void {
    // Fixed discounts and minimum totals are amounts of the network currency.
    this.moneySources.register('pricing', async () => {
      const [rule] = await this.db
        .select({ one: sql<number>`1` })
        .from(promotionRules)
        .where(sql`${promotionRules.type} = 'item_total'`)
        .limit(1);
      if (rule) return true;
      const [action] = await this.db
        .select({ one: sql<number>`1` })
        .from(promotionActions)
        .where(
          sql`${promotionActions.config} ? 'amount' or ${promotionActions.config} ? 'amountPerUnit'`,
        )
        .limit(1);
      return !!action;
    });
  }

  /** Newest first. */
  async list(query: {
    limit: number;
    cursor?: string;
    active?: boolean;
  }): Promise<{ items: PromotionSummaryDto[]; nextCursor: string | null }> {
    const rows = await this.db
      .select({
        id: promotions.id,
        name: promotions.name,
        active: promotions.active,
        startsAt: promotions.startsAt,
        expiresAt: promotions.expiresAt,
        usageLimit: promotions.usageLimit,
        usageCount: usageCountSql,
        codeCount: codeCountSql,
      })
      .from(promotions)
      .where(
        and(
          query.active === undefined
            ? undefined
            : eq(promotions.active, query.active),
          query.cursor ? lt(promotions.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(promotions.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return {
      items: page.items.map((r) => ({
        ...r,
        startsAt: r.startsAt?.toISOString() ?? null,
        expiresAt: r.expiresAt?.toISOString() ?? null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** `404` when missing. */
  async get(
    id: string,
    db: Database | Transaction = this.db,
  ): Promise<PromotionDto> {
    const [row] = await db
      .select({
        promotion: promotions,
        usageCount: usageCountSql,
        codeCount: codeCountSql,
      })
      .from(promotions)
      .where(eq(promotions.id, id));
    if (!row) throw promotionNotFound();
    const rules = await db
      .select()
      .from(promotionRules)
      .where(eq(promotionRules.promotionId, id))
      .orderBy(asc(promotionRules.id));
    const actions = await db
      .select()
      .from(promotionActions)
      .where(eq(promotionActions.promotionId, id))
      .orderBy(asc(promotionActions.id));
    const p = row.promotion;
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      active: p.active,
      startsAt: p.startsAt?.toISOString() ?? null,
      expiresAt: p.expiresAt?.toISOString() ?? null,
      usageLimit: p.usageLimit,
      usageCount: row.usageCount,
      codeCount: row.codeCount,
      // Stored config already holds money as strings.
      rules: rules.map((r) => ({
        type: r.type,
        ...(r.config as object),
      })) as PromotionDto['rules'],
      actions: actions.map((a) => ({
        type: a.type,
        ...(a.config as object),
      })) as PromotionDto['actions'],
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  async create(input: PromotionInput): Promise<PromotionDto> {
    await this.assertReferences(input);
    const id = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(promotions)
        .values(promotionValues(input))
        .returning({ id: promotions.id });
      await this.insertParts(tx, row!.id, input);
      return row!.id;
    });
    return this.get(id);
  }

  /** Replaces the fields, rules and actions as a whole; locks the promotion. */
  async update(id: string, input: PromotionInput): Promise<PromotionDto> {
    await this.assertReferences(input);
    await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: promotions.id })
        .from(promotions)
        .where(eq(promotions.id, id))
        .for('update');
      if (!locked) throw promotionNotFound();
      await tx
        .update(promotions)
        .set(promotionValues(input))
        .where(eq(promotions.id, id));
      await tx.delete(promotionRules).where(eq(promotionRules.promotionId, id));
      await tx
        .delete(promotionActions)
        .where(eq(promotionActions.promotionId, id));
      await this.insertParts(tx, id, input);
    });
    return this.get(id);
  }

  async listCodes(
    promotionId: string,
    query: { limit: number; cursor?: string },
  ): Promise<{ items: CouponCodeDto[]; nextCursor: string | null }> {
    await this.assertExists(promotionId);
    const rows = await this.db
      .select({
        id: couponCodes.id,
        code: couponCodes.code,
        usageLimit: couponCodes.usageLimit,
        createdAt: couponCodes.createdAt,
        usageCount: sql<number>`(select count(*)::int from ${promotionRedemptions} where ${promotionRedemptions.couponCodeId} = ${COUPON_CODE_ID} and ${promotionRedemptions.releasedAt} is null)`,
      })
      .from(couponCodes)
      .where(
        and(
          eq(couponCodes.promotionId, promotionId),
          query.cursor ? lt(couponCodes.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(couponCodes.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return {
      items: page.items.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * One code (`409 COUPON_CODE_TAKEN` when it exists) or a batch of random
   * ones (`ON CONFLICT DO NOTHING`, the missing ones are generated again).
   */
  async createCodes(
    promotionId: string,
    request: CreateCodesRequest,
  ): Promise<CouponCodeDto[]> {
    await this.assertExists(promotionId);
    return this.db.transaction(async (tx) => {
      if (request.code !== undefined) {
        const [row] = await tx
          .insert(couponCodes)
          .values({
            promotionId,
            code: request.code,
            usageLimit: request.usageLimit ?? null,
          })
          .onConflictDoNothing({ target: couponCodes.code })
          .returning();
        if (!row) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            code: COUPON_CODE_TAKEN,
            message: 'This coupon code already exists',
          });
        }
        return [toCodeDto(row)];
      }
      const batch = request.batch!;
      const created: (typeof couponCodes.$inferSelect)[] = [];
      for (
        let round = 0;
        round < BATCH_ROUNDS && created.length < batch.count;
        round++
      ) {
        const missing = batch.count - created.length;
        const candidates = new Set<string>();
        while (candidates.size < missing) {
          candidates.add(randomCode(batch.prefix ?? ''));
        }
        const rows = await tx
          .insert(couponCodes)
          .values(
            [...candidates].map((code) => ({
              promotionId,
              code,
              usageLimit: batch.usageLimit ?? null,
            })),
          )
          .onConflictDoNothing({ target: couponCodes.code })
          .returning();
        created.push(...rows);
      }
      if (created.length < batch.count) {
        throw new ConflictException('Could not generate enough unique codes');
      }
      return created.map(toCodeDto);
    });
  }

  /** `404`; `409` when the code was ever redeemed (history stays). */
  async deleteCode(promotionId: string, codeId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [code] = await tx
        .select({ id: couponCodes.id })
        .from(couponCodes)
        .where(
          and(
            eq(couponCodes.id, codeId),
            eq(couponCodes.promotionId, promotionId),
          ),
        )
        .for('update');
      if (!code) throw new NotFoundException('Coupon code not found');
      const [used] = await tx
        .select({ id: promotionRedemptions.id })
        .from(promotionRedemptions)
        .where(eq(promotionRedemptions.couponCodeId, codeId))
        .limit(1);
      if (used) {
        throw new ConflictException('The code has been redeemed');
      }
      await tx.delete(couponCodes).where(eq(couponCodes.id, codeId));
    });
  }

  private async assertExists(id: string): Promise<void> {
    const [row] = await this.db
      .select({ id: promotions.id })
      .from(promotions)
      .where(eq(promotions.id, id));
    if (!row) throw promotionNotFound();
  }

  private async insertParts(
    tx: Transaction,
    promotionId: string,
    input: PromotionInput,
  ): Promise<void> {
    if (input.rules.length) {
      await tx.insert(promotionRules).values(
        input.rules.map((r) => ({
          promotionId,
          type: r.type,
          config: ruleConfig(r),
        })),
      );
    }
    await tx.insert(promotionActions).values(
      input.actions.map((a) => ({
        promotionId,
        type: a.type,
        config: actionConfig(a),
      })),
    );
  }

  /** `400` listing the product, taxon and location ids that do not exist. */
  private async assertReferences(input: PromotionInput): Promise<void> {
    const ids = (type: 'product' | 'taxon' | 'location') =>
      input.rules.flatMap((r) => {
        if (r.type !== type) return [];
        return r.type === 'product'
          ? r.productIds
          : r.type === 'taxon'
            ? r.taxonIds
            : r.type === 'location'
              ? r.locationIds
              : [];
      });
    const productIds = ids('product');
    const taxonIds = ids('taxon');
    const locationIds = ids('location');
    const [products, taxons, locations] = [
      await this.catalog.existingProductIds(productIds),
      await this.catalog.existingTaxonIds(taxonIds),
      await this.locations.existingIds(locationIds),
    ];
    const unknown = [
      ...productIds.filter((i) => !products.has(i)).map((i) => `product ${i}`),
      ...taxonIds.filter((i) => !taxons.has(i)).map((i) => `taxon ${i}`),
      ...locationIds
        .filter((i) => !locations.has(i))
        .map((i) => `location ${i}`),
    ];
    if (unknown.length) {
      throw new BadRequestException(`Unknown ids: ${unknown.join(', ')}`);
    }
  }
}

function promotionValues(input: PromotionInput) {
  return {
    name: input.name,
    description: input.description ?? null,
    active: input.active,
    startsAt: input.startsAt ? new Date(input.startsAt) : null,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    usageLimit: input.usageLimit ?? null,
  };
}

function randomCode(prefix: string): string {
  let out = prefix;
  for (let i = 0; i < CODE_RANDOM_LENGTH; i++) {
    out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

function toCodeDto(row: typeof couponCodes.$inferSelect): CouponCodeDto {
  return {
    id: row.id,
    code: row.code,
    usageLimit: row.usageLimit,
    usageCount: 0,
    createdAt: row.createdAt.toISOString(),
  };
}

const promotionNotFound = () => new NotFoundException('Promotion not found');
