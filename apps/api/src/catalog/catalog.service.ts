import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { likePattern } from '../database/like-pattern.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  readTranslations,
  type Translations,
  type TranslationsPatch,
  writeTranslations,
} from '../i18n/content-translations.js';
import { toPage } from '../openapi/pagination.contract.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import {
  type KitType,
  optionTypes,
  optionValues,
  prices,
  type Product,
  type ProductStatus,
  type ProductVariant,
  productOptionTypes,
  products,
  productTaxons,
  productVariants,
  taxons,
  variantComponents,
  variantOptionValues,
} from './catalog.schema.js';
import { PRODUCT_TRANSLATIONS } from './catalog.translations.js';
import { assertValidComposition, type ComponentInput } from './composition.js';
import { ProductMediaService, type ProductMediaView } from './media.service.js';
import {
  assertValidCombination,
  collidesWithout,
  combinationKey,
  type OptionValueRef,
} from './option-combination.js';

type Metadata = Record<string, unknown>;

/** One line of a kit's recipe, with what screens show about the component. */
export interface VariantComponentView {
  variantId: string;
  sku: string;
  productName: string;
  qty: number;
}

/**
 * A variant with its option values, in the order of the product's option
 * types, its recipe in position order (empty unless it is a kit) and its
 * selling price in minor units (null when not priced).
 */
export type VariantWithOptions = ProductVariant & {
  optionValueIds: string[];
  components: VariantComponentView[];
  price: bigint | null;
};

/**
 * A product with its live (not deleted) variants, master first, the live
 * taxons it is in and the option types it varies by, in order.
 */
export type ProductWithVariants = Product & {
  variants: VariantWithOptions[];
  taxonIds: string[];
  optionTypeIds: string[];
  /** Photos in display order (CAT-05). */
  media: ProductMediaView[];
  /** Stored translations by locale (PLT-16); only when reading one product. */
  translations?: Translations<'name' | 'description'>;
};

/** What other modules show about a variant (stock, documents). */
export interface VariantSummary {
  id: string;
  sku: string;
  productId: string;
  productName: string;
  isMaster: boolean;
  /** The variant or its product is soft-deleted; history still shows it. */
  deleted: boolean;
}

/** A variant on the POS screen: what the cashier picks from. */
export interface CounterVariant {
  id: string;
  sku: string;
  productName: string;
  /** Option values in the order of the product's option types; empty for a single variant. */
  label: string[];
  kitType: KitType;
  price: bigint;
}

export interface NewProduct {
  name: string;
  slug: string;
  description?: string;
  status: ProductStatus;
  /** SKU of the master variant. */
  sku: string;
  /** Selling price of the master, minor units. */
  price?: bigint;
  publicMetadata?: Metadata;
  privateMetadata?: Metadata;
}

export interface ProductChanges {
  name?: string;
  slug?: string;
  description?: string | null;
  status?: ProductStatus;
  publicMetadata?: Metadata;
  privateMetadata?: Metadata;
  translations?: TranslationsPatch<'name' | 'description'>;
}

export interface VariantInput {
  sku?: string;
  position?: number;
  /** One value per option type of the product; on update replaces them. */
  optionValueIds?: string[];
  /** Selling price in minor units; null on update removes it. */
  price?: bigint | null;
  publicMetadata?: Metadata;
  privateMetadata?: Metadata;
}

/**
 * The variants that can be sold: the non-master ones, or the master when the
 * product has no others (Spree's rule). Carts, prices and stock use these.
 */
export function sellableVariants<T extends ProductVariant>(variants: T[]): T[] {
  const options = variants.filter((v) => !v.isMaster);
  return options.length ? options : variants.filter((v) => v.isMaster);
}

/**
 * The pre-checks give a readable message; the unique indexes are the real
 * guarantee when two requests race — their violation is a 409 as well.
 */
function conflictOnDuplicate(error: unknown): never {
  const { code, cause } = error as { code?: string; cause?: { code?: string } };
  if ((cause?.code ?? code) === '23505') {
    throw new ConflictException('Slug or SKU is already used');
  }
  throw error;
}

/**
 * Condition on `products`: linked to the live taxon or to any of its
 * descendants (`ltree <@`); `400` for an unknown or deleted taxon.
 */
export async function inTaxonSubtree(
  db: Database,
  taxonId: string,
): Promise<SQL> {
  const [taxon] = await db
    .select({ taxonomyId: taxons.taxonomyId, path: taxons.path })
    .from(taxons)
    .where(and(eq(taxons.id, taxonId), isNull(taxons.deletedAt)));
  if (!taxon) throw new BadRequestException('Unknown taxon');
  return underTaxons(db, taxon.taxonomyId, [taxon.path]);
}

/**
 * Condition on `products`: linked to one of the paths of the taxonomy or to a
 * live taxon below one of them.
 */
export function underTaxons(
  db: Database,
  taxonomyId: string,
  paths: readonly string[],
): SQL {
  return exists(
    db
      .select({ id: productTaxons.productId })
      .from(productTaxons)
      .innerJoin(taxons, eq(taxons.id, productTaxons.taxonId))
      .where(
        and(
          eq(productTaxons.productId, products.id),
          eq(taxons.taxonomyId, taxonomyId),
          isNull(taxons.deletedAt),
          or(...paths.map((path) => sql`${taxons.path} <@ ${path}::ltree`)),
        ),
      ),
  );
}

function kitList(kits: { kitSku: string }[]): string {
  return `live kit ${kits.map((k) => k.kitSku).join(', ')}`;
}

const variantsOfProduct = alias(productVariants, 'variants_of_product');
const live = isNull(products.deletedAt);
const liveVariant = isNull(productVariants.deletedAt);
const liveOptionValue = isNull(optionValues.deletedAt);
const liveOptionType = isNull(optionTypes.deletedAt);

/**
 * A master variant is sold only while its product has no other live variant.
 * Shared by `sellableRows` (the sale path) and `counterVariants` (the POS
 * list), so what the counter offers and what a sale accepts cannot drift.
 */
const masterSoldAlone = (db: Database | Transaction) =>
  or(
    eq(productVariants.isMaster, false),
    notExists(
      db
        .select({ one: sql`1` })
        .from(variantsOfProduct)
        .where(
          and(
            eq(variantsOfProduct.productId, productVariants.productId),
            eq(variantsOfProduct.isMaster, false),
            isNull(variantsOfProduct.deletedAt),
          ),
        ),
    ),
  );

/**
 * Products and variants. The only code that reads or writes `products` and
 * `product_variants`; other modules will call it (INV-01 adds what it needs).
 */
@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly moneySources: MoneySourceRegistry,
    private readonly media: ProductMediaService,
    private readonly contentLocales: ContentLocales,
  ) {}

  onModuleInit(): void {
    // Selling prices are amounts in the network currency: any price locks it.
    this.moneySources.register('catalog', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(prices)
        .limit(1);
      return rows.length > 0;
    });
  }

  async list(query: {
    limit: number;
    cursor?: string;
    status?: ProductStatus;
    q?: string;
    taxonId?: string;
    kitType?: KitType;
  }): Promise<{ items: ProductWithVariants[]; nextCursor: string | null }> {
    const search = query.q ? likePattern(query.q) : undefined;
    const inTaxon = query.taxonId
      ? await inTaxonSubtree(this.db, query.taxonId)
      : undefined;
    const rows = await this.db
      .select()
      .from(products)
      .where(
        and(
          live,
          query.status ? eq(products.status, query.status) : undefined,
          query.cursor ? lt(products.id, query.cursor) : undefined,
          inTaxon,
          query.kitType
            ? exists(
                this.db
                  .select({ id: productVariants.id })
                  .from(productVariants)
                  .where(
                    and(
                      eq(productVariants.productId, products.id),
                      liveVariant,
                      eq(productVariants.kitType, query.kitType),
                    ),
                  ),
              )
            : undefined,
          search
            ? or(
                ilike(products.name, search),
                exists(
                  this.db
                    .select({ id: productVariants.id })
                    .from(productVariants)
                    .where(
                      and(
                        eq(productVariants.productId, products.id),
                        liveVariant,
                        ilike(productVariants.sku, search),
                      ),
                    ),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(products.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return { ...page, items: await this.withVariants(page.items) };
  }

  async get(id: string): Promise<ProductWithVariants> {
    const [row] = await this.db
      .select()
      .from(products)
      .where(and(eq(products.id, id), live));
    if (!row) throw new NotFoundException('Product not found');
    const [product] = await this.withVariants([row]);
    const translations = await readTranslations(this.db, PRODUCT_TRANSLATIONS, [
      id,
    ]);
    return { ...product, translations: translations.get(id) ?? {} };
  }

  async create(input: NewProduct): Promise<ProductWithVariants> {
    await this.assertSlugFree(input.slug);
    await this.assertSkuFree(this.db, input.sku);
    const product = await this.db
      .transaction(async (tx) => {
        const [row] = await tx
          .insert(products)
          .values({
            name: input.name,
            slug: input.slug,
            description: input.description,
            status: input.status,
            publicMetadata: input.publicMetadata,
            privateMetadata: input.privateMetadata,
          })
          .returning();
        const [master] = await tx
          .insert(productVariants)
          .values({ productId: row.id, sku: input.sku, isMaster: true })
          .returning({ id: productVariants.id });
        // A new product has only its master, so the master is sellable.
        if (input.price !== undefined) {
          await this.setPrice(tx, master.id, input.price);
        }
        return row;
      })
      .catch(conflictOnDuplicate);
    this.logger.log(`Product ${product.id} created`);
    return this.get(product.id);
  }

  async update(
    id: string,
    changes: ProductChanges,
  ): Promise<ProductWithVariants> {
    const { translations: patch, ...fields } = changes;
    // Validated first: an unsupported locale changes nothing.
    const translationChanges = this.contentLocales.changes(
      patch,
      PRODUCT_TRANSLATIONS.fields,
    );
    await this.get(id);
    if (fields.slug) await this.assertSlugFree(fields.slug, id);
    await this.db
      .transaction(async (tx) => {
        await tx
          .update(products)
          .set({ ...fields, updatedAt: new Date() })
          .where(eq(products.id, id));
        await writeTranslations(
          tx,
          PRODUCT_TRANSLATIONS,
          id,
          translationChanges,
        );
      })
      .catch(conflictOnDuplicate);
    this.logger.log(
      `Product ${id} changed: ${Object.keys(changes).join(', ')}`,
    );
    return this.get(id);
  }

  /**
   * SKU and product name of the given variants in one query. Includes
   * soft-deleted variants and products: ledgers reference them forever.
   */
  async variantSummaries(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Map<string, VariantSummary>> {
    if (!ids.length) return new Map();
    const rows = await db
      .select({
        id: productVariants.id,
        sku: productVariants.sku,
        productId: productVariants.productId,
        productName: products.name,
        isMaster: productVariants.isMaster,
        variantDeletedAt: productVariants.deletedAt,
        productDeletedAt: products.deletedAt,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(inArray(productVariants.id, [...ids]));
    return new Map(
      rows.map(({ variantDeletedAt, productDeletedAt, ...row }) => [
        row.id,
        { ...row, deleted: !!(variantDeletedAt ?? productDeletedAt) },
      ]),
    );
  }

  /** The ids among `ids` that are live products. */
  async existingProductIds(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await db
      .select({ id: products.id })
      .from(products)
      .where(and(inArray(products.id, [...ids]), live));
    return new Set(rows.map((r) => r.id));
  }

  /** Names of the live products among `ids`. */
  async productNames(ids: readonly string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(and(inArray(products.id, [...ids]), live));
    return new Map(rows.map(({ id, name }) => [id, name]));
  }

  /** The ids among `ids` that are live taxons. */
  async existingTaxonIds(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await db
      .select({ id: taxons.id })
      .from(taxons)
      .where(and(inArray(taxons.id, [...ids]), isNull(taxons.deletedAt)));
    return new Set(rows.map((r) => r.id));
  }

  /**
   * For each variant, which of the given taxons hold its product, directly
   * or through a descendant (`ltree <@`, as `inTaxonSubtree`); one query.
   * Variants without a match are absent from the map.
   */
  async variantsInTaxons(
    variantIds: readonly string[],
    taxonIds: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    if (!variantIds.length || !taxonIds.length) return result;
    const linked = alias(taxons, 'linked_taxons');
    const rows = await db
      .select({ variantId: productVariants.id, taxonId: taxons.id })
      .from(productVariants)
      .innerJoin(
        productTaxons,
        eq(productTaxons.productId, productVariants.productId),
      )
      .innerJoin(linked, eq(linked.id, productTaxons.taxonId))
      .innerJoin(
        taxons,
        and(
          eq(taxons.taxonomyId, linked.taxonomyId),
          sql`${linked.path} <@ ${taxons.path}`,
        ),
      )
      .where(
        and(
          inArray(productVariants.id, [...variantIds]),
          inArray(taxons.id, [...taxonIds]),
          isNull(taxons.deletedAt),
          isNull(linked.deletedAt),
        ),
      );
    for (const { variantId, taxonId } of rows) {
      const set = result.get(variantId) ?? new Set<string>();
      set.add(taxonId);
      result.set(variantId, set);
    }
    return result;
  }

  /**
   * For documents that put stock on a shelf (receipts): every id must be a
   * live variant of a live product that can be sold (`sellableVariants`: a
   * master only while the product has no other live variants) and not
   * made to order (it holds no stock), otherwise `400` listing the ids.
   */
  async assertStockable(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const ok = new Set(
      (await this.sellableRows(unique, db))
        .filter((r) => r.kitType !== 'made_to_order')
        .map((r) => r.id),
    );
    const bad = unique.filter((id) => !ok.has(id));
    if (bad.length) {
      throw new BadRequestException(
        `Variants that cannot hold stock (unknown, deleted, not sellable or made to order): ${bad.join(', ')}`,
      );
    }
  }

  /**
   * The given ids a customer can see: sellable variants (`sellableVariants`)
   * of live products with `status = 'active'`. Unknown, draft, deleted and
   * hidden-master ids are absent.
   */
  async storefrontVisible(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Set<string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Set();
    const rows = await this.sellableRows(unique, db, { activeOnly: true });
    return new Set(rows.map((r) => r.id));
  }

  /**
   * What the counter sells (POS-01): the variants `storefrontVisible` accepts
   * that also have a selling price, newest first (keyset on the variant id).
   * `q` matches the product name or the SKU, case-insensitive; `kitType`
   * keeps one kit type only. Returns
   * `limit + 1` rows at most, for `toPage`.
   */
  async counterVariants(query: {
    q?: string;
    /** Only variants of this kit type (the bouquet builder lists `none`). */
    kitType?: KitType;
    limit: number;
    cursor?: string;
  }): Promise<CounterVariant[]> {
    const search = query.q ? likePattern(query.q) : undefined;
    const rows = await this.db
      .select({
        id: productVariants.id,
        sku: productVariants.sku,
        productId: productVariants.productId,
        productName: products.name,
        kitType: productVariants.kitType,
        price: prices.amount,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .innerJoin(prices, eq(prices.variantId, productVariants.id))
      .where(
        and(
          liveVariant,
          live,
          eq(products.status, 'active'),
          masterSoldAlone(this.db),
          query.kitType
            ? eq(productVariants.kitType, query.kitType)
            : undefined,
          search
            ? or(
                ilike(products.name, search),
                ilike(productVariants.sku, search),
              )
            : undefined,
          query.cursor ? lt(productVariants.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(productVariants.id))
      .limit(query.limit + 1);
    const labels = await this.optionLabels(rows.map((r) => r.id));
    return rows.map(({ productId: _productId, ...r }) => ({
      ...r,
      label: labels.get(r.id) ?? [],
    }));
  }

  /** Option value names per variant, in the order of the product's option types. */
  private async optionLabels(
    variantIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (!variantIds.length) return result;
    const rows = await this.db
      .select({
        variantId: variantOptionValues.variantId,
        name: optionValues.name,
      })
      .from(variantOptionValues)
      .innerJoin(
        optionValues,
        eq(optionValues.id, variantOptionValues.optionValueId),
      )
      .innerJoin(
        productVariants,
        eq(productVariants.id, variantOptionValues.variantId),
      )
      .innerJoin(
        productOptionTypes,
        and(
          eq(productOptionTypes.productId, productVariants.productId),
          eq(productOptionTypes.optionTypeId, optionValues.optionTypeId),
        ),
      )
      .where(inArray(variantOptionValues.variantId, [...variantIds]))
      .orderBy(asc(productOptionTypes.position), asc(optionValues.id));
    for (const r of rows) {
      const names = result.get(r.variantId) ?? [];
      names.push(r.name);
      result.set(r.variantId, names);
    }
    return result;
  }

  /**
   * Current selling price of the given variants, for `PriceCalculator`: live
   * variants of live products that have a `prices` row, one query. Unknown,
   * deleted and unpriced ids are absent. Product status is not checked —
   * visibility is `storefrontVisible`'s job. Pass the caller's transaction to
   * read the price inside it.
   */
  async sellingPrices(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Map<string, bigint>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await db
      .select({ id: productVariants.id, amount: prices.amount })
      .from(prices)
      .innerJoin(productVariants, eq(productVariants.id, prices.variantId))
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(inArray(prices.variantId, unique), liveVariant, live));
    return new Map(rows.map((r) => [r.id, r.amount]));
  }

  /**
   * Ids of `made_to_order` kits whose recipe has any of these variants as a
   * component. Does not filter by liveness: callers apply visibility.
   */
  async madeToOrderKitsUsing(
    componentIds: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<string[]> {
    if (!componentIds.length) return [];
    const rows = await db
      .selectDistinct({ id: productVariants.id })
      .from(variantComponents)
      .innerJoin(
        productVariants,
        eq(productVariants.id, variantComponents.kitVariantId),
      )
      .where(
        and(
          inArray(variantComponents.componentVariantId, [...componentIds]),
          eq(productVariants.kitType, 'made_to_order'),
        ),
      );
    return rows.map((r) => r.id);
  }

  /**
   * Kit type and recipe (components in recipe order) of the given variants,
   * soft-deleted ones included; two queries. Ids that are not variants are
   * absent from the result. Does not lock: a recipe changed meanwhile is a
   * valid outcome.
   */
  async kitRecipes(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<
    Map<
      string,
      { kitType: KitType; components: { variantId: string; qty: number }[] }
    >
  > {
    const unique = [...new Set(ids)];
    const result = new Map<
      string,
      { kitType: KitType; components: { variantId: string; qty: number }[] }
    >();
    if (!unique.length) return result;
    const [variants, components] = await Promise.all([
      db
        .select({ id: productVariants.id, kitType: productVariants.kitType })
        .from(productVariants)
        .where(inArray(productVariants.id, unique)),
      db
        .select({
          kitVariantId: variantComponents.kitVariantId,
          variantId: variantComponents.componentVariantId,
          qty: variantComponents.qty,
        })
        .from(variantComponents)
        .where(inArray(variantComponents.kitVariantId, unique))
        .orderBy(asc(variantComponents.position)),
    ]);
    for (const v of variants) {
      result.set(v.id, { kitType: v.kitType, components: [] });
    }
    for (const c of components) {
      result
        .get(c.kitVariantId)
        ?.components.push({ variantId: c.variantId, qty: c.qty });
    }
    return result;
  }

  /**
   * For assemblies: every id must be a live, sellable variant that is a
   * stocked kit, otherwise `400` listing the ids.
   */
  async assertAssemblable(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const ok = new Set(
      (await this.sellableRows(unique, db))
        .filter((r) => r.kitType === 'stocked')
        .map((r) => r.id),
    );
    const bad = unique.filter((id) => !ok.has(id));
    if (bad.length) {
      throw new BadRequestException(
        `Variants that cannot be assembled (unknown, deleted, not sellable or not a stocked kit): ${bad.join(', ')}`,
      );
    }
  }

  /**
   * Replaces the kit type and the recipe of a variant. Locks the kit's
   * product and the components' products in id order, so concurrent recipe
   * writes and deletes serialize without deadlocks.
   */
  async setComposition(
    productId: string,
    variantId: string,
    input: { kitType: KitType; components: ComponentInput[] },
  ): Promise<VariantWithOptions> {
    const { kitType, components } = input;
    assertValidComposition(variantId, kitType, components);
    const componentIds = components.map((c) => c.variantId);
    await this.db.transaction(async (tx) => {
      // The components' products are known only from their variants; the
      // rows are checked again below, under the locks.
      const componentProducts = componentIds.length
        ? await tx
            .select({ productId: productVariants.productId })
            .from(productVariants)
            .where(inArray(productVariants.id, componentIds))
        : [];
      const lockIds = [
        ...new Set([productId, ...componentProducts.map((r) => r.productId)]),
      ];
      const locked = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(inArray(products.id, lockIds), live))
        .orderBy(asc(products.id))
        .for('update');
      if (!locked.some((r) => r.id === productId)) {
        throw new NotFoundException('Product not found');
      }
      const [variant] = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.id, variantId),
            eq(productVariants.productId, productId),
            liveVariant,
          ),
        );
      if (!variant) throw new NotFoundException('Variant not found');
      // Clearing a recipe is always allowed; only a kit must be sellable.
      const [self] =
        kitType === 'none'
          ? [variant]
          : await this.sellableRows([variantId], tx);
      if (!self) {
        throw new BadRequestException('Only a sellable variant can be a kit');
      }
      if (componentIds.length) {
        const ok = new Set(
          (await this.sellableRows(componentIds, tx))
            .filter((r) => r.kitType === 'none')
            .map((r) => r.id),
        );
        const bad = componentIds.filter((id) => !ok.has(id));
        if (bad.length) {
          throw new BadRequestException(
            `Components must be live, sellable variants that are not kits: ${bad.join(', ')}`,
          );
        }
      }
      if (kitType !== 'none') {
        const usedIn = await this.liveKitsUsing(tx, [variantId]);
        if (usedIn.length) {
          throw new ConflictException(
            `The variant is a component of ${kitList(usedIn)}; a component cannot be a kit`,
          );
        }
      }
      await tx
        .delete(variantComponents)
        .where(eq(variantComponents.kitVariantId, variantId));
      if (components.length) {
        await tx.insert(variantComponents).values(
          components.map((c, position) => ({
            kitVariantId: variantId,
            componentVariantId: c.variantId,
            qty: c.qty,
            position,
          })),
        );
      }
      await tx
        .update(productVariants)
        .set({ kitType })
        .where(eq(productVariants.id, variantId));
    });
    this.logger.log(`Variant ${variantId} composition set`);
    return this.getVariant(productId, variantId);
  }

  /** Soft-deletes the product and its variants; history keeps the rows. */
  async remove(id: string): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      // Same lock as variant writes: a variant added meanwhile is deleted too.
      await this.lockProduct(tx, id);
      const variantIds = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(and(eq(productVariants.productId, id), liveVariant));
      const usedIn = (
        await this.liveKitsUsing(
          tx,
          variantIds.map((v) => v.id),
        )
      ).filter((k) => k.kitProductId !== id);
      if (usedIn.length) {
        throw new ConflictException(
          `A variant of the product is a component of ${kitList(usedIn)}; remove it from the recipe first`,
        );
      }
      await tx
        .update(productVariants)
        .set({ deletedAt: now })
        .where(and(eq(productVariants.productId, id), liveVariant));
      await tx
        .update(products)
        .set({ deletedAt: now })
        .where(eq(products.id, id));
    });
    this.logger.log(`Product ${id} deleted`);
  }

  /**
   * Locks the product row, then checks and writes the variant and its
   * combination: concurrent writes to one product's variants are serialized.
   */
  async addVariant(
    productId: string,
    input: VariantInput & { sku: string },
  ): Promise<VariantWithOptions> {
    const { optionValueIds = [], price, ...fields } = input;
    const variant = await this.db
      .transaction(async (tx) => {
        await this.lockProduct(tx, productId);
        const [master] = await tx
          .select({ id: productVariants.id, kitType: productVariants.kitType })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.productId, productId),
              eq(productVariants.isMaster, true),
              liveVariant,
            ),
          );
        if (
          master &&
          (master.kitType !== 'none' ||
            (await this.liveKitsUsing(tx, [master.id])).length)
        ) {
          throw new ConflictException(
            'The master variant is a kit or a component of one, and with another variant the master would stop being sellable; clear its composition first',
          );
        }
        await this.assertSkuFree(tx, fields.sku);
        await this.checkCombination(
          tx,
          await this.productTypeIds(tx, productId),
          productId,
          optionValueIds,
        );
        const [row] = await tx
          .insert(productVariants)
          .values({ ...fields, productId, isMaster: false })
          .returning();
        if (optionValueIds.length) {
          await tx.insert(variantOptionValues).values(
            optionValueIds.map((optionValueId) => ({
              variantId: row.id,
              optionValueId,
            })),
          );
        }
        // With a non-master variant the master is no longer sold: its price
        // goes now, so it cannot come back if the variants are deleted later.
        if (master) await this.setPrice(tx, master.id, null);
        if (price != null) await this.setPrice(tx, row.id, price);
        return row;
      })
      .catch(conflictOnDuplicate);
    this.logger.log(`Variant ${variant.id} added to product ${productId}`);
    return this.getVariant(productId, variant.id);
  }

  async updateVariant(
    productId: string,
    variantId: string,
    changes: VariantInput,
  ): Promise<VariantWithOptions> {
    const { optionValueIds, price, ...fields } = changes;
    await this.db
      .transaction(async (tx) => {
        await this.lockProduct(tx, productId);
        const [variant] = await tx
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.id, variantId),
              eq(productVariants.productId, productId),
              liveVariant,
            ),
          );
        if (!variant) throw new NotFoundException('Variant not found');
        if (variant.isMaster && optionValueIds?.length) {
          throw new BadRequestException('The master variant has no options');
        }
        if (fields.sku) await this.assertSkuFree(tx, fields.sku, variantId);
        if (price != null && variant.isMaster) {
          // Under the product lock: no variant can be added meanwhile.
          const [other] = await tx
            .select({ id: productVariants.id })
            .from(productVariants)
            .where(
              and(
                eq(productVariants.productId, productId),
                eq(productVariants.isMaster, false),
                liveVariant,
              ),
            )
            .limit(1);
          if (other) {
            throw new BadRequestException(
              'The master variant is not sold while the product has other variants; price those instead',
            );
          }
        }
        if (price !== undefined) await this.setPrice(tx, variantId, price);
        if (optionValueIds && !variant.isMaster) {
          await this.checkCombination(
            tx,
            await this.productTypeIds(tx, productId),
            productId,
            optionValueIds,
            variantId,
          );
          await tx
            .delete(variantOptionValues)
            .where(eq(variantOptionValues.variantId, variantId));
          if (optionValueIds.length) {
            await tx.insert(variantOptionValues).values(
              optionValueIds.map((optionValueId) => ({
                variantId,
                optionValueId,
              })),
            );
          }
        }
        await tx
          .update(productVariants)
          .set(Object.keys(fields).length ? fields : { updatedAt: new Date() })
          .where(eq(productVariants.id, variantId));
      })
      .catch(conflictOnDuplicate);
    return this.getVariant(productId, variantId);
  }

  /**
   * Replaces the option types a product varies by (order = position).
   * Adding is allowed only while the product has no non-master variants;
   * removing strips the values of the removed types from its variants unless
   * that would make two variants identical.
   */
  async setOptionTypes(
    productId: string,
    optionTypeIds: string[],
  ): Promise<ProductWithVariants> {
    if (new Set(optionTypeIds).size !== optionTypeIds.length) {
      throw new BadRequestException('Duplicate option types');
    }
    await this.db.transaction(async (tx) => {
      await this.lockProduct(tx, productId);
      if (optionTypeIds.length) {
        const types = await tx
          .select({ id: optionTypes.id })
          .from(optionTypes)
          .where(and(inArray(optionTypes.id, optionTypeIds), liveOptionType))
          .for('share');
        if (types.length !== optionTypeIds.length) {
          throw new BadRequestException('Unknown option type');
        }
      }
      const current = await this.productTypeIds(tx, productId);
      const added = optionTypeIds.filter((id) => !current.includes(id));
      const removed = current.filter((id) => !optionTypeIds.includes(id));
      const nonMaster = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.productId, productId),
            liveVariant,
            eq(productVariants.isMaster, false),
          ),
        );
      if (added.length && nonMaster.length) {
        throw new ConflictException(
          'Option types can be added only while the product has no variants besides the master; delete its variants first',
        );
      }
      if (removed.length && nonMaster.length) {
        const ids = nonMaster.map((v) => v.id);
        const rows = await tx
          .select({
            variantId: variantOptionValues.variantId,
            id: optionValues.id,
            optionTypeId: optionValues.optionTypeId,
          })
          .from(variantOptionValues)
          .innerJoin(
            optionValues,
            eq(optionValues.id, variantOptionValues.optionValueId),
          )
          .where(inArray(variantOptionValues.variantId, ids));
        const variants = ids.map((id) => ({
          values: rows.filter((r) => r.variantId === id),
        }));
        // With no option types left, variants differ by SKU only (CAT-01).
        if (
          optionTypeIds.length &&
          collidesWithout(variants, new Set(removed))
        ) {
          throw new ConflictException(
            'Removing these option types would leave variants with the same options',
          );
        }
        const stripped = rows
          .filter((r) => removed.includes(r.optionTypeId))
          .map((r) => r.id);
        if (stripped.length) {
          await tx
            .delete(variantOptionValues)
            .where(
              and(
                inArray(variantOptionValues.variantId, ids),
                inArray(variantOptionValues.optionValueId, stripped),
              ),
            );
        }
      }
      await tx
        .delete(productOptionTypes)
        .where(eq(productOptionTypes.productId, productId));
      if (optionTypeIds.length) {
        await tx.insert(productOptionTypes).values(
          optionTypeIds.map((optionTypeId, position) => ({
            productId,
            optionTypeId,
            position,
          })),
        );
      }
    });
    this.logger.log(`Product ${productId} option types replaced`);
    return this.get(productId);
  }

  /** The master goes only together with its product. */
  async removeVariant(productId: string, variantId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Every write to a product's variants takes the product lock.
      await this.lockProduct(tx, productId);
      const [variant] = await tx
        .select({ isMaster: productVariants.isMaster })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.id, variantId),
            eq(productVariants.productId, productId),
            liveVariant,
          ),
        );
      if (!variant) throw new NotFoundException('Variant not found');
      if (variant.isMaster) {
        throw new BadRequestException(
          'The master variant is deleted only together with its product',
        );
      }
      const usedIn = await this.liveKitsUsing(tx, [variantId]);
      if (usedIn.length) {
        throw new ConflictException(
          `The variant is a component of ${kitList(usedIn)}; remove it from the recipe first`,
        );
      }
      await tx
        .update(productVariants)
        .set({ deletedAt: new Date() })
        .where(eq(productVariants.id, variantId));
      // Its photos stay and show for the whole product.
      await this.media.detachVariant(tx, variantId);
    });
  }

  /**
   * The given ids that can be sold (live, live product, a master only while
   * its product has no other live variants), with their kit type.
   */
  private async sellableRows(
    ids: readonly string[],
    db: Database | Transaction,
    options: { activeOnly?: boolean } = {},
  ): Promise<{ id: string; kitType: KitType }[]> {
    return db
      .select({ id: productVariants.id, kitType: productVariants.kitType })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          inArray(productVariants.id, [...ids]),
          liveVariant,
          live,
          options.activeOnly ? eq(products.status, 'active') : undefined,
          masterSoldAlone(db),
        ),
      );
  }

  /** Live kits (live variant of a live product) whose recipe has these variants. */
  private async liveKitsUsing(
    tx: Transaction,
    componentIds: readonly string[],
  ): Promise<{ kitSku: string; kitProductId: string }[]> {
    if (!componentIds.length) return [];
    return tx
      .selectDistinct({
        kitSku: productVariants.sku,
        kitProductId: productVariants.productId,
      })
      .from(variantComponents)
      .innerJoin(
        productVariants,
        eq(productVariants.id, variantComponents.kitVariantId),
      )
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          inArray(variantComponents.componentVariantId, [...componentIds]),
          liveVariant,
          live,
        ),
      )
      .orderBy(asc(productVariants.sku));
  }

  private async getVariant(
    productId: string,
    variantId: string,
  ): Promise<VariantWithOptions> {
    const product = await this.get(productId);
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) throw new NotFoundException('Variant not found');
    return variant;
  }

  private async assertSlugFree(slug: string, exceptId?: string): Promise<void> {
    const [taken] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.slug, slug),
          live,
          exceptId ? ne(products.id, exceptId) : undefined,
        ),
      );
    if (taken) throw new ConflictException('This slug is already used');
  }

  /**
   * Sets (upserts) or, with null, removes the price of a variant. Call it under
   * the product lock, after checking that the variant is sellable.
   */
  private async setPrice(
    tx: Transaction,
    variantId: string,
    amount: bigint | null,
  ): Promise<void> {
    if (amount === null) {
      await tx.delete(prices).where(eq(prices.variantId, variantId));
      return;
    }
    await tx
      .insert(prices)
      .values({ variantId, amount })
      .onConflictDoUpdate({
        target: prices.variantId,
        set: { amount, updatedAt: new Date() },
      });
  }

  /** Locks the live product row until the end of the transaction. */
  private async lockProduct(tx: Transaction, productId: string): Promise<void> {
    const [row] = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, productId), live))
      .for('update');
    if (!row) throw new NotFoundException('Product not found');
  }

  private async productTypeIds(
    tx: Transaction,
    productId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ id: productOptionTypes.optionTypeId })
      .from(productOptionTypes)
      .where(eq(productOptionTypes.productId, productId))
      .orderBy(asc(productOptionTypes.position));
    return rows.map((r) => r.id);
  }

  /**
   * The combination must be complete and valid for the product (400) and,
   * when the product has option types, not taken by another live non-master
   * variant (409). Call it under the product lock.
   */
  private async checkCombination(
    tx: Transaction,
    productTypeIds: string[],
    productId: string,
    valueIds: string[],
    exceptVariantId?: string,
  ): Promise<void> {
    const found: OptionValueRef[] = valueIds.length
      ? await tx
          .select({
            id: optionValues.id,
            optionTypeId: optionValues.optionTypeId,
          })
          .from(optionValues)
          .where(and(inArray(optionValues.id, valueIds), liveOptionValue))
          .for('share')
      : [];
    assertValidCombination(productTypeIds, valueIds, found);
    if (!productTypeIds.length) return;
    const rows = await tx
      .select({
        variantId: variantOptionValues.variantId,
        valueId: variantOptionValues.optionValueId,
      })
      .from(variantOptionValues)
      .innerJoin(
        productVariants,
        eq(productVariants.id, variantOptionValues.variantId),
      )
      .where(
        and(
          eq(productVariants.productId, productId),
          liveVariant,
          eq(productVariants.isMaster, false),
          exceptVariantId ? ne(productVariants.id, exceptVariantId) : undefined,
        ),
      );
    const byVariant = new Map<string, string[]>();
    for (const row of rows) {
      byVariant.set(row.variantId, [
        ...(byVariant.get(row.variantId) ?? []),
        row.valueId,
      ]);
    }
    const key = combinationKey(valueIds);
    for (const ids of byVariant.values()) {
      if (combinationKey(ids) === key) {
        throw new ConflictException(
          'Another variant already has these options',
        );
      }
    }
  }

  private async assertSkuFree(
    executor: Pick<Database, 'select'>,
    sku: string,
    exceptId?: string,
  ): Promise<void> {
    const [taken] = await executor
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.sku, sku),
          liveVariant,
          exceptId ? ne(productVariants.id, exceptId) : undefined,
        ),
      );
    if (taken) throw new ConflictException(`SKU ${sku} is already used`);
  }

  private async withVariants(rows: Product[]): Promise<ProductWithVariants[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const links = await this.db
      .select({
        productId: productTaxons.productId,
        taxonId: productTaxons.taxonId,
      })
      .from(productTaxons)
      .innerJoin(taxons, eq(taxons.id, productTaxons.taxonId))
      .where(
        and(inArray(productTaxons.productId, ids), isNull(taxons.deletedAt)),
      )
      .orderBy(asc(productTaxons.taxonId));
    const variants = await this.db
      .select()
      .from(productVariants)
      .where(and(inArray(productVariants.productId, ids), liveVariant))
      .orderBy(
        desc(productVariants.isMaster),
        asc(productVariants.position),
        asc(productVariants.id),
      );
    const typeLinks = await this.db
      .select({
        productId: productOptionTypes.productId,
        optionTypeId: productOptionTypes.optionTypeId,
      })
      .from(productOptionTypes)
      .where(inArray(productOptionTypes.productId, ids))
      .orderBy(asc(productOptionTypes.position));
    const valueLinks = variants.length
      ? await this.db
          .select({
            variantId: variantOptionValues.variantId,
            id: optionValues.id,
            optionTypeId: optionValues.optionTypeId,
          })
          .from(variantOptionValues)
          .innerJoin(
            optionValues,
            eq(optionValues.id, variantOptionValues.optionValueId),
          )
          .where(
            and(
              inArray(
                variantOptionValues.variantId,
                variants.map((v) => v.id),
              ),
              liveOptionValue,
            ),
          )
      : [];
    const componentRows = variants.length
      ? await this.db
          .select({
            kitVariantId: variantComponents.kitVariantId,
            variantId: variantComponents.componentVariantId,
            sku: productVariants.sku,
            productName: products.name,
            qty: variantComponents.qty,
          })
          .from(variantComponents)
          .innerJoin(
            productVariants,
            eq(productVariants.id, variantComponents.componentVariantId),
          )
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(
            inArray(
              variantComponents.kitVariantId,
              variants.map((v) => v.id),
            ),
          )
          .orderBy(asc(variantComponents.position))
      : [];
    const priceRows = variants.length
      ? await this.db
          .select({ variantId: prices.variantId, amount: prices.amount })
          .from(prices)
          .where(
            inArray(
              prices.variantId,
              variants.map((v) => v.id),
            ),
          )
      : [];
    const priceOf = new Map(priceRows.map((p) => [p.variantId, p.amount]));
    const mediaOf = await this.media.forProducts(ids);
    return rows.map((row) => {
      const typeIds = typeLinks
        .filter((l) => l.productId === row.id)
        .map((l) => l.optionTypeId);
      return {
        ...row,
        optionTypeIds: typeIds,
        variants: variants
          .filter((v) => v.productId === row.id)
          .map((v) => ({
            ...v,
            optionValueIds: valueLinks
              .filter((l) => l.variantId === v.id)
              .sort(
                (a, b) =>
                  typeIds.indexOf(a.optionTypeId) -
                  typeIds.indexOf(b.optionTypeId),
              )
              .map((l) => l.id),
            components: componentRows
              .filter((c) => c.kitVariantId === v.id)
              .map(({ kitVariantId: _kit, ...c }) => c),
            price: priceOf.get(v.id) ?? null,
          })),
        taxonIds: links
          .filter((l) => l.productId === row.id)
          .map((l) => l.taxonId),
        media: mediaOf.get(row.id) ?? [],
      };
    });
  }
}
