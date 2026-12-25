import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DATABASE, type Database } from '../database/database.module.js';
import { likePattern } from '../database/like-pattern.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  localizedColumn,
  translationJoin,
} from '../i18n/content-translations.js';
import { toPage } from '../openapi/pagination.contract.js';
import { ObjectStorage } from '../storage/object-storage.js';
import {
  type KitType,
  optionTypes,
  optionTypeTranslations,
  optionValues,
  optionValueTranslations,
  prices,
  productMedia,
  productMediaTranslations,
  productOptionTypes,
  products,
  productTaxons,
  productTranslations,
  productVariants,
  taxonomies,
  taxonomyTranslations,
  taxons,
  taxonTranslations,
  variantComponents,
  variantOptionValues,
} from './catalog.schema.js';
import {
  inTaxonSubtree,
  sellableVariants,
  underTaxons,
} from './catalog.service.js';
import {
  MEDIA_TRANSLATIONS,
  OPTION_TYPE_TRANSLATIONS,
  OPTION_VALUE_TRANSLATIONS,
  PRODUCT_TRANSLATIONS,
  TAXON_TRANSLATIONS,
  TAXONOMY_TRANSLATIONS,
} from './catalog.translations.js';
import {
  parseProductCursor,
  priceCursor,
  type ProductCursor,
} from './product-cursor.js';
import type { ProductSort } from './storefront.contract.js';
import {
  TaxonPhotoService,
  type TaxonPhotoView,
} from './taxon-photo.service.js';
import { depthFirst } from './taxonomy.service.js';
import {
  type FilterValue,
  type UsableValue,
  usableFilters,
} from './usable-filters.js';

export interface StorefrontImage {
  url: string;
  width: number;
  height: number;
  alt: string | null;
}

/** A product in a list: what a card shows. */
export interface StorefrontProductCard {
  id: string;
  slug: string;
  name: string;
  image: StorefrontImage | null;
  /** Lowest and highest price of its storefront variants, minor units. */
  priceMin: bigint;
  priceMax: bigint;
}

export interface StorefrontMedia extends StorefrontImage {
  id: string;
  variantId: string | null;
}

export interface StorefrontOptionValue {
  id: string;
  slug: string;
  name: string;
}

export interface StorefrontOptionType {
  id: string;
  slug: string;
  name: string;
  values: StorefrontOptionValue[];
}

export interface StorefrontVariant {
  id: string;
  sku: string;
  kitType: KitType;
  /** In the order of the product's option types. */
  optionValueIds: string[];
  price: bigint;
}

/** A variant as a line of a cart or an order shows it. */
export interface StorefrontVariantCard {
  id: string;
  /** Null when the storefront has no page for it (withdrawn, deleted). */
  productSlug: string | null;
  productName: string;
  /** Names of its option values, in the order of the product's option types. */
  options: string[];
  image: StorefrontImage | null;
}

/** A line of a bouquet's composition as the customer sees it. */
export interface StorefrontComponent {
  name: string;
  /** Names of its option values, in the order of its option types. */
  options: string[];
  qty: number;
}

/** A taxon a product is in, enough for breadcrumbs and links. */
export interface StorefrontProductTaxon {
  id: string;
  taxonomyId: string;
  taxonomySlug: string;
  path: string;
  name: string;
}

export interface StorefrontProduct {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  media: StorefrontMedia[];
  optionTypes: StorefrontOptionType[];
  variants: (StorefrontVariant & { components: StorefrontComponent[] })[];
  taxons: StorefrontProductTaxon[];
  updatedAt: Date;
}

export interface StorefrontTaxon {
  id: string;
  parentId: string | null;
  slug: string;
  path: string;
  name: string;
  description: string | null;
  photo: TaxonPhotoView | null;
  position: number;
  depth: number;
}

export interface StorefrontTaxonomy {
  id: string;
  slug: string;
  name: string;
  /** Depth-first: parent before children, siblings by position. */
  taxons: StorefrontTaxon[];
}

export interface StorefrontProductsQuery {
  locale?: string;
  limit: number;
  cursor?: string;
  /** The category of the page: always applies, next to `taxonIds`. */
  taxonId?: string;
  /** OR inside a taxonomy, AND across taxonomies. */
  taxonIds?: string[];
  optionValueIds?: string[];
  q?: string;
  /** Both ends included, minor units. */
  priceFrom?: bigint;
  priceTo?: bigint;
  /** By price means by the lowest price; `cursor` must be of the same order. */
  sort?: ProductSort;
}

/** What is worth offering next to the filters of a query (`usableFilters`). */
export interface StorefrontFilters {
  total: number;
  totalInAllStores: number;
  optionTypeIds: string[];
  optionValues: UsableValue[];
  taxonomyIds: string[];
  taxons: UsableValue[];
  locations: UsableValue[];
  priceMin: bigint | null;
  priceMax: bigint | null;
}

export interface SitemapEntry {
  id: string;
  slug: string;
  updatedAt: Date;
}

/**
 * Option value ids grouped by option type, in the order the types first
 * appear: the option filter matches one value of every group (OR inside a
 * group, AND across groups).
 */
export function groupByOptionType(
  values: readonly { id: string; optionTypeId: string }[],
): string[][] {
  const groups = new Map<string, string[]>();
  for (const value of values) {
    groups.set(value.optionTypeId, [
      ...(groups.get(value.optionTypeId) ?? []),
      value.id,
    ]);
  }
  return [...groups.values()];
}

/** The products behind the cursor in the order of the list. */
function after(
  cursor: ProductCursor,
  sort: ProductSort | undefined,
  lowestPrice: SQL,
): SQL {
  const older = lt(products.id, cursor.id);
  if (cursor.price === null) return older;
  const beyond = sort === 'price_asc' ? gt : lt;
  return or(
    beyond(lowestPrice, cursor.price),
    and(eq(lowestPrice, cursor.price), older),
  ) as SQL;
}

/** Another variant of the same product, for the "hidden master" rule. */
const otherVariant = alias(productVariants, 'other_variant');

/**
 * The public, read-only catalog (STF-01). One visibility rule for every
 * method: a storefront variant is a live, sellable (`sellableVariants`),
 * priced variant of a live product with `status = 'active'`; a product is
 * visible when it has at least one. Content is read in the requested locale
 * with per-field fallback to the base (PLT-16).
 */
@Injectable()
export class StorefrontCatalogService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly contentLocales: ContentLocales,
    private readonly storage: ObjectStorage,
    private readonly taxonPhotos: TaxonPhotoService,
  ) {}

  /**
   * `options.variantIds` is an allow-list: a product matches only through one
   * of its storefront variants in the list (the same variant that satisfies
   * the option and price filters). `options.productIds` narrows to these
   * products. Empty list: empty page.
   */
  async listProducts(
    query: StorefrontProductsQuery,
    options: {
      variantIds?: readonly string[];
      productIds?: readonly string[];
    } = {},
  ): Promise<{
    items: StorefrontProductCard[];
    nextCursor: string | null;
  }> {
    if (options.variantIds?.length === 0 || options.productIds?.length === 0) {
      return { items: [], nextCursor: null };
    }
    const locale = this.contentLocales.resolve(query.locale);
    const name = localizedColumn<string>(
      productTranslations.name,
      products.name,
    );
    const groups = query.optionValueIds?.length
      ? groupByOptionType(await this.liveOptionValues(query.optionValueIds))
      : [];
    // Every id unknown or deleted: a stale link narrows to nothing rather
    // than silently showing the unfiltered catalog.
    if (query.optionValueIds?.length && !groups.length) {
      return { items: [], nextCursor: null };
    }
    const trees = new Map<string, string[]>();
    for (const { taxonomyId, path } of await this.liveTaxons(query.taxonIds)) {
      trees.set(taxonomyId, [...(trees.get(taxonomyId) ?? []), path]);
    }
    if (query.taxonIds?.length && !trees.size) {
      return { items: [], nextCursor: null };
    }
    const inTaxon = query.taxonId
      ? await inTaxonSubtree(this.db, query.taxonId)
      : undefined;
    const byPrice = query.sort === 'price_asc' || query.sort === 'price_desc';
    const lowestPrice = this.lowestPrice();
    const cursor = query.cursor ? parseProductCursor(query.cursor) : undefined;
    const rows = await this.db
      .select({
        id: products.id,
        slug: products.slug,
        name,
        lowestPrice: byPrice ? lowestPrice : sql<null>`null`,
      })
      .from(products)
      .leftJoin(
        productTranslations,
        translationJoin(PRODUCT_TRANSLATIONS, products.id, locale),
      )
      .where(
        and(
          this.visibleProduct(groups, {
            variantIds: options.variantIds,
            priceFrom: query.priceFrom,
            priceTo: query.priceTo,
          }),
          options.productIds
            ? inArray(products.id, [...options.productIds])
            : undefined,
          cursor ? after(cursor, query.sort, lowestPrice) : undefined,
          inTaxon,
          ...[...trees].map(([taxonomyId, paths]) =>
            underTaxons(this.db, taxonomyId, paths),
          ),
          query.q ? ilike(name, likePattern(query.q)) : undefined,
        ),
      )
      // Equal prices: newest first, as in the list by age.
      .orderBy(
        ...(byPrice
          ? [query.sort === 'price_asc' ? asc(lowestPrice) : desc(lowestPrice)]
          : []),
        desc(products.id),
      )
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const ids = page.items.map((r) => r.id);
    const variants = await this.storefrontVariants(ids);
    const images = await this.firstImages(ids, locale);
    const lastPrice = page.items.at(-1)?.lowestPrice;
    return {
      nextCursor:
        page.nextCursor && lastPrice
          ? priceCursor(page.nextCursor, BigInt(lastPrice))
          : page.nextCursor,
      // A row passed the visibility filter; a price removed between the two
      // queries leaves it without variants, and it is left out.
      items: page.items.flatMap((row) => {
        const amounts = (variants.get(row.id) ?? []).map((v) => v.price);
        if (!amounts.length) return [];
        return [
          {
            id: row.id,
            slug: row.slug,
            name: row.name,
            image: images.get(row.id) ?? null,
            priceMin: amounts.reduce(min),
            priceMax: amounts.reduce(max),
          },
        ];
      }),
    };
  }

  /**
   * Which option values, taxons and stores still find a product of
   * `listProducts` for the same query, how many each, and the length of that
   * list. `available` holds the variants every
   * active store can sell, the chosen one included. Reads the variants of all
   * matching products at once: a few thousand rows at most in a flower catalog.
   */
  async usableFilters(
    query: Omit<StorefrontProductsQuery, 'limit' | 'cursor' | 'sort'> & {
      locationId?: string;
    },
    available: ReadonlyMap<string, readonly string[]>,
  ): Promise<StorefrontFilters> {
    const locale = this.contentLocales.resolve(query.locale);
    const options = query.optionValueIds?.length
      ? await this.liveOptionValues(query.optionValueIds)
      : [];
    const chosenTaxons = await this.liveTaxons(query.taxonIds);
    const inTaxon = query.taxonId
      ? await inTaxonSubtree(this.db, query.taxonId)
      : undefined;
    const rows = await this.db
      .select({
        variantId: productVariants.id,
        productId: productVariants.productId,
        price: prices.amount,
        valueId: optionValues.id,
        optionTypeId: optionTypes.id,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .innerJoin(prices, eq(prices.variantId, productVariants.id))
      .leftJoin(
        productTranslations,
        translationJoin(PRODUCT_TRANSLATIONS, products.id, locale),
      )
      .leftJoin(
        variantOptionValues,
        eq(variantOptionValues.variantId, productVariants.id),
      )
      .leftJoin(
        optionValues,
        and(
          eq(optionValues.id, variantOptionValues.optionValueId),
          isNull(optionValues.deletedAt),
        ),
      )
      .leftJoin(
        optionTypes,
        and(
          eq(optionTypes.id, optionValues.optionTypeId),
          isNull(optionTypes.deletedAt),
        ),
      )
      .where(
        and(
          isNull(products.deletedAt),
          eq(products.status, 'active'),
          this.storefrontVariant(),
          inTaxon,
          query.q
            ? ilike(
                localizedColumn<string>(
                  productTranslations.name,
                  products.name,
                ),
                likePattern(query.q),
              )
            : undefined,
        ),
      );
    const taxonsOf = await this.taxonsWithAncestors([
      ...new Set(rows.map((row) => row.productId)),
    ]);
    const candidates = new Map<
      string,
      { id: string; productId: string; price: bigint; values: FilterValue[] }
    >();
    for (const row of rows) {
      const candidate = candidates.get(row.variantId) ?? {
        id: row.variantId,
        productId: row.productId,
        price: row.price,
        values: [...(taxonsOf.get(row.productId) ?? [])],
      };
      if (row.valueId && row.optionTypeId) {
        candidate.values.push({ id: row.valueId, groupId: row.optionTypeId });
      }
      candidates.set(row.variantId, candidate);
    }
    const { groupIds, values, ...rest } = usableFilters(
      [...candidates.values()],
      {
        values: [
          ...options.map((v) => ({ id: v.id, groupId: v.optionTypeId })),
          ...chosenTaxons.map((t) => ({ id: t.id, groupId: t.taxonomyId })),
        ],
        locationId: query.locationId,
        priceFrom: query.priceFrom,
        priceTo: query.priceTo,
      },
      available,
    );
    const inTrees = [...taxonsOf.values()].flat();
    const trees = new Set(inTrees.map((taxon) => taxon.groupId));
    const taxonSet = new Set(inTrees.map((taxon) => taxon.id));
    const usable: StorefrontFilters = {
      optionTypeIds: groupIds.filter((id) => !trees.has(id)),
      optionValues: values.filter(({ id }) => !taxonSet.has(id)),
      taxonomyIds: groupIds.filter((id) => trees.has(id)),
      taxons: values.filter(({ id }) => taxonSet.has(id)),
      ...rest,
    };
    // Only unknown ids of a kind: the list is empty until one of them is
    // replaced by a known value of the same kind.
    const noOptions = !!query.optionValueIds?.length && !options.length;
    const noTaxons = !!query.taxonIds?.length && !chosenTaxons.length;
    if (!noOptions && !noTaxons) return usable;
    return {
      ...usable,
      total: 0,
      totalInAllStores: 0,
      optionValues: noTaxons ? [] : usable.optionValues,
      taxons: noOptions ? [] : usable.taxons,
      locations: [],
      priceMin: null,
      priceMax: null,
    };
  }

  /**
   * Variants as the lines of a cart or an order show them, in no order;
   * unknown ids are absent. Deleted and withdrawn ones are answered too: the
   * line is still there, only without a page to open.
   */
  async variantCards(
    ids: readonly string[],
    localeTag?: string,
  ): Promise<StorefrontVariantCard[]> {
    if (!ids.length) return [];
    const locale = this.contentLocales.resolve(localeTag);
    const rows = await this.db
      .select({
        id: productVariants.id,
        productId: products.id,
        productSlug: products.slug,
        productName: localizedColumn<string>(
          productTranslations.name,
          products.name,
        ),
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(
        productTranslations,
        translationJoin(PRODUCT_TRANSLATIONS, products.id, locale),
      )
      .where(inArray(productVariants.id, [...ids]));
    if (!rows.length) return [];
    const productIds = [...new Set(rows.map((row) => row.productId))];
    const visible = await this.db
      .select({ id: products.id })
      .from(products)
      .where(and(inArray(products.id, productIds), this.visibleProduct([])));
    const withPage = new Set(visible.map((product) => product.id));
    const options = await this.optionNames(
      rows.map((row) => row.id),
      locale,
    );
    const images = await this.variantImages(rows, locale);
    return rows.map(({ productId, productSlug, ...row }) => ({
      ...row,
      productSlug: withPage.has(productId) ? productSlug : null,
      options: options.get(row.id) ?? [],
      image: images.get(row.id) ?? null,
    }));
  }

  /** One visible product by slug; `404` for an unknown, draft, deleted or unpriced one. */
  async getProduct(
    slug: string,
    localeTag?: string,
  ): Promise<StorefrontProduct> {
    const locale = this.contentLocales.resolve(localeTag);
    const [row] = await this.db
      .select({
        id: products.id,
        slug: products.slug,
        name: localizedColumn<string>(productTranslations.name, products.name),
        description: localizedColumn<string | null>(
          productTranslations.description,
          products.description,
        ),
        updatedAt: products.updatedAt,
      })
      .from(products)
      .leftJoin(
        productTranslations,
        translationJoin(PRODUCT_TRANSLATIONS, products.id, locale),
      )
      .where(
        and(
          eq(products.slug, slug),
          isNull(products.deletedAt),
          eq(products.status, 'active'),
        ),
      );
    const variants = row
      ? ((await this.storefrontVariants([row.id])).get(row.id) ?? [])
      : [];
    if (!row || !variants.length) {
      throw new NotFoundException('Product not found');
    }

    const types = await this.db
      .select({
        id: optionTypes.id,
        slug: optionTypes.slug,
        name: localizedColumn<string>(
          optionTypeTranslations.name,
          optionTypes.name,
        ),
      })
      .from(productOptionTypes)
      .innerJoin(
        optionTypes,
        eq(optionTypes.id, productOptionTypes.optionTypeId),
      )
      .leftJoin(
        optionTypeTranslations,
        translationJoin(OPTION_TYPE_TRANSLATIONS, optionTypes.id, locale),
      )
      .where(
        and(
          eq(productOptionTypes.productId, row.id),
          isNull(optionTypes.deletedAt),
        ),
      )
      .orderBy(asc(productOptionTypes.position));
    const links = await this.db
      .select({
        variantId: variantOptionValues.variantId,
        id: optionValues.id,
        optionTypeId: optionValues.optionTypeId,
        slug: optionValues.slug,
        name: localizedColumn<string>(
          optionValueTranslations.name,
          optionValues.name,
        ),
      })
      .from(variantOptionValues)
      .innerJoin(
        optionValues,
        eq(optionValues.id, variantOptionValues.optionValueId),
      )
      .leftJoin(
        optionValueTranslations,
        translationJoin(OPTION_VALUE_TRANSLATIONS, optionValues.id, locale),
      )
      .where(
        and(
          inArray(
            variantOptionValues.variantId,
            variants.map((v) => v.id),
          ),
          isNull(optionValues.deletedAt),
        ),
      )
      .orderBy(asc(optionValues.position), asc(optionValues.id));
    const typeOrder = types.map((t) => t.id);

    const variantIds = new Set(variants.map((v) => v.id));
    const components = await this.components([...variantIds], locale);
    return {
      ...row,
      // Photos of a hidden master or an unpriced variant are not shown.
      media: (await this.media(row.id, locale)).filter(
        (m) => m.variantId === null || variantIds.has(m.variantId),
      ),
      optionTypes: types.flatMap((type) => {
        const values = new Map<string, StorefrontOptionValue>();
        for (const link of links) {
          if (link.optionTypeId === type.id && !values.has(link.id)) {
            values.set(link.id, {
              id: link.id,
              slug: link.slug,
              name: link.name,
            });
          }
        }
        // A type none of the storefront variants uses is left out.
        return values.size ? [{ ...type, values: [...values.values()] }] : [];
      }),
      variants: variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        kitType: v.kitType,
        price: v.price,
        components: components.get(v.id) ?? [],
        optionValueIds: links
          .filter((l) => l.variantId === v.id)
          .sort(
            (a, b) =>
              typeOrder.indexOf(a.optionTypeId) -
              typeOrder.indexOf(b.optionTypeId),
          )
          .map((l) => l.id),
      })),
      taxons: await this.productTaxons(row.id, locale),
    };
  }

  /** Every live taxonomy with its live taxons, depth-first. */
  async taxonomies(localeTag?: string): Promise<StorefrontTaxonomy[]> {
    const locale = this.contentLocales.resolve(localeTag);
    const trees = await this.db
      .select({
        id: taxonomies.id,
        slug: taxonomies.slug,
        name: localizedColumn<string>(
          taxonomyTranslations.name,
          taxonomies.name,
        ),
      })
      .from(taxonomies)
      .leftJoin(
        taxonomyTranslations,
        translationJoin(TAXONOMY_TRANSLATIONS, taxonomies.id, locale),
      )
      .where(isNull(taxonomies.deletedAt))
      .orderBy(asc(taxonomies.position), asc(taxonomies.id));
    if (!trees.length) return [];
    const nodes = await this.db
      .select({
        ...getTableColumns(taxons),
        name: localizedColumn<string>(taxonTranslations.name, taxons.name),
        description: localizedColumn<string | null>(
          taxonTranslations.description,
          taxons.description,
        ),
      })
      .from(taxons)
      .leftJoin(
        taxonTranslations,
        translationJoin(TAXON_TRANSLATIONS, taxons.id, locale),
      )
      .where(
        and(
          inArray(
            taxons.taxonomyId,
            trees.map((t) => t.id),
          ),
          isNull(taxons.deletedAt),
        ),
      );
    const photos = await this.taxonPhotos.forTaxons(nodes.map((n) => n.id));
    return trees.map((tree) => ({
      ...tree,
      taxons: depthFirst(nodes.filter((n) => n.taxonomyId === tree.id)).map(
        (n) => ({
          id: n.id,
          parentId: n.parentId,
          slug: n.slug,
          path: n.path,
          name: n.name,
          description: n.description,
          photo: photos.get(n.id) ?? null,
          position: n.position,
          depth: n.depth,
        }),
      ),
    }));
  }

  /** Every live option type with its live values, in position order. */
  async optionTypes(localeTag?: string): Promise<StorefrontOptionType[]> {
    const locale = this.contentLocales.resolve(localeTag);
    const types = await this.db
      .select({
        id: optionTypes.id,
        slug: optionTypes.slug,
        name: localizedColumn<string>(
          optionTypeTranslations.name,
          optionTypes.name,
        ),
      })
      .from(optionTypes)
      .leftJoin(
        optionTypeTranslations,
        translationJoin(OPTION_TYPE_TRANSLATIONS, optionTypes.id, locale),
      )
      .where(isNull(optionTypes.deletedAt))
      .orderBy(asc(optionTypes.position), asc(optionTypes.id));
    if (!types.length) return [];
    const values = await this.db
      .select({
        id: optionValues.id,
        optionTypeId: optionValues.optionTypeId,
        slug: optionValues.slug,
        name: localizedColumn<string>(
          optionValueTranslations.name,
          optionValues.name,
        ),
      })
      .from(optionValues)
      .leftJoin(
        optionValueTranslations,
        translationJoin(OPTION_VALUE_TRANSLATIONS, optionValues.id, locale),
      )
      .where(
        and(
          inArray(
            optionValues.optionTypeId,
            types.map((t) => t.id),
          ),
          isNull(optionValues.deletedAt),
        ),
      )
      .orderBy(asc(optionValues.position), asc(optionValues.id));
    return types.map((type) => ({
      ...type,
      values: values
        .filter((v) => v.optionTypeId === type.id)
        .map(({ optionTypeId: _type, ...v }) => v),
    }));
  }

  /** Visible products for the sitemap, newest first. */
  async sitemap(query: {
    limit: number;
    cursor?: string;
  }): Promise<{ items: SitemapEntry[]; nextCursor: string | null }> {
    const rows = await this.db
      .select({
        id: products.id,
        slug: products.slug,
        updatedAt: products.updatedAt,
      })
      .from(products)
      .where(
        and(
          this.visibleProduct([]),
          query.cursor ? lt(products.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(products.id))
      .limit(query.limit + 1);
    return toPage(rows, query.limit);
  }

  /**
   * Condition on `product_variants` (inside a query on `products`): a live,
   * priced variant that can be sold — not a master while its product has a
   * live non-master variant. The SQL twin of `storefrontVariants`.
   */
  private storefrontVariant(): SQL {
    return and(
      isNull(productVariants.deletedAt),
      exists(
        this.db
          .select({ one: sql`1` })
          .from(prices)
          .where(eq(prices.variantId, productVariants.id)),
      ),
      or(
        eq(productVariants.isMaster, false),
        notExists(
          this.db
            .select({ one: sql`1` })
            .from(otherVariant)
            .where(
              and(
                eq(otherVariant.productId, productVariants.productId),
                eq(otherVariant.isMaster, false),
                isNull(otherVariant.deletedAt),
              ),
            ),
        ),
      ),
    ) as SQL;
  }

  /** The lowest price among the storefront variants, inside a query on `products`. */
  private lowestPrice(): SQL<string> {
    return sql<string>`(${this.db
      .select({ amount: sql`min(${prices.amount})` })
      .from(productVariants)
      .innerJoin(prices, eq(prices.variantId, productVariants.id))
      .where(
        and(
          eq(productVariants.productId, products.id),
          this.storefrontVariant(),
        ),
      )})`;
  }

  /**
   * Condition on `products`: live, active, with a storefront variant that
   * has one value of every option group and passes the other filters too.
   */
  private visibleProduct(
    optionGroups: string[][],
    {
      variantIds,
      priceFrom,
      priceTo,
    }: {
      variantIds?: readonly string[];
      priceFrom?: bigint;
      priceTo?: bigint;
    } = {},
  ): SQL {
    const priced = priceFrom !== undefined || priceTo !== undefined;
    return and(
      isNull(products.deletedAt),
      eq(products.status, 'active'),
      exists(
        this.db
          .select({ one: sql`1` })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.productId, products.id),
              this.storefrontVariant(),
              variantIds
                ? sql`${productVariants.id} = ANY(${sql.param([...variantIds])}::uuid[])`
                : undefined,
              priced
                ? exists(
                    this.db
                      .select({ one: sql`1` })
                      .from(prices)
                      .where(
                        and(
                          eq(prices.variantId, productVariants.id),
                          priceFrom === undefined
                            ? undefined
                            : gte(prices.amount, priceFrom),
                          priceTo === undefined
                            ? undefined
                            : lte(prices.amount, priceTo),
                        ),
                      ),
                  )
                : undefined,
              ...optionGroups.map((group) =>
                exists(
                  this.db
                    .select({ one: sql`1` })
                    .from(variantOptionValues)
                    .where(
                      and(
                        eq(variantOptionValues.variantId, productVariants.id),
                        inArray(variantOptionValues.optionValueId, group),
                      ),
                    ),
                ),
              ),
            ),
          ),
      ),
    ) as SQL;
  }

  /**
   * The filter's option values with their types, in the order given. Unknown
   * and deleted ids (or values of a deleted type) are dropped, so a stale
   * link still lists products instead of failing.
   */
  private async liveOptionValues(
    ids: readonly string[],
  ): Promise<{ id: string; optionTypeId: string }[]> {
    const rows = await this.db
      .select({ id: optionValues.id, optionTypeId: optionValues.optionTypeId })
      .from(optionValues)
      .innerJoin(optionTypes, eq(optionTypes.id, optionValues.optionTypeId))
      .where(
        and(
          inArray(optionValues.id, [...ids]),
          isNull(optionValues.deletedAt),
          isNull(optionTypes.deletedAt),
        ),
      );
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }

  /** The filter's taxons; unknown and deleted ids are dropped, as above. */
  private async liveTaxons(
    ids: readonly string[] = [],
  ): Promise<{ id: string; taxonomyId: string; path: string }[]> {
    if (!ids.length) return [];
    return this.db
      .select({
        id: taxons.id,
        taxonomyId: taxons.taxonomyId,
        path: taxons.path,
      })
      .from(taxons)
      .where(and(inArray(taxons.id, [...ids]), isNull(taxons.deletedAt)));
  }

  /**
   * The live taxons of each product with everything above them, grouped by
   * taxonomy: a product is found in all of these. Products in none are absent.
   */
  private async taxonsWithAncestors(
    productIds: readonly string[],
  ): Promise<Map<string, FilterValue[]>> {
    const result = new Map<string, FilterValue[]>();
    if (!productIds.length) return result;
    const linked = alias(taxons, 'linked_taxons');
    const rows = await this.db
      .selectDistinct({
        productId: productTaxons.productId,
        id: taxons.id,
        groupId: taxons.taxonomyId,
      })
      .from(productTaxons)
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
          inArray(productTaxons.productId, [...productIds]),
          isNull(linked.deletedAt),
          isNull(taxons.deletedAt),
        ),
      );
    for (const { productId, ...value } of rows) {
      result.set(productId, [...(result.get(productId) ?? []), value]);
    }
    return result;
  }

  /**
   * Storefront variants of the given products (position order), by product
   * id; products with none are absent. Status of the product is the caller's
   * check.
   */
  private async storefrontVariants(
    productIds: readonly string[],
  ): Promise<Map<string, StorefrontVariant[]>> {
    const result = new Map<string, StorefrontVariant[]>();
    if (!productIds.length) return result;
    const rows = await this.db
      .select({ variant: productVariants, price: prices.amount })
      .from(productVariants)
      .leftJoin(prices, eq(prices.variantId, productVariants.id))
      .where(
        and(
          inArray(productVariants.productId, [...productIds]),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.position), asc(productVariants.id));
    const byProduct = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = byProduct.get(row.variant.productId) ?? [];
      list.push(row);
      byProduct.set(row.variant.productId, list);
    }
    for (const [productId, list] of byProduct) {
      const sellable = new Set(
        sellableVariants(list.map((r) => r.variant)).map((v) => v.id),
      );
      const variants = list.flatMap(({ variant, price }) =>
        sellable.has(variant.id) && price !== null
          ? [
              {
                id: variant.id,
                sku: variant.sku,
                kitType: variant.kitType,
                optionValueIds: [],
                price,
              },
            ]
          : [],
      );
      if (variants.length) result.set(productId, variants);
    }
    return result;
  }

  /**
   * What the kits among the variants are made of, by variant id and in recipe
   * order; plain variants are absent. Only what a customer may see: no ids,
   * SKUs or prices of the components.
   */
  private async components(
    variantIds: readonly string[],
    locale: string | null,
  ): Promise<Map<string, StorefrontComponent[]>> {
    const rows = await this.db
      .select({
        kitVariantId: variantComponents.kitVariantId,
        componentVariantId: variantComponents.componentVariantId,
        qty: variantComponents.qty,
        name: localizedColumn<string>(productTranslations.name, products.name),
      })
      .from(variantComponents)
      .innerJoin(
        productVariants,
        eq(productVariants.id, variantComponents.componentVariantId),
      )
      .innerJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(
        productTranslations,
        translationJoin(PRODUCT_TRANSLATIONS, products.id, locale),
      )
      .where(inArray(variantComponents.kitVariantId, [...variantIds]))
      .orderBy(
        asc(variantComponents.position),
        asc(variantComponents.componentVariantId),
      );
    const result = new Map<string, StorefrontComponent[]>();
    if (!rows.length) return result;

    const options = await this.optionNames(
      [...new Set(rows.map((r) => r.componentVariantId))],
      locale,
    );
    for (const row of rows) {
      const list = result.get(row.kitVariantId) ?? [];
      list.push({
        name: row.name,
        options: options.get(row.componentVariantId) ?? [],
        qty: row.qty,
      });
      result.set(row.kitVariantId, list);
    }
    return result;
  }

  /**
   * Names of the option values of each variant, in the order of the option
   * types of its product; variants without any are absent.
   */
  private async optionNames(
    variantIds: readonly string[],
    locale: string | null,
  ): Promise<Map<string, string[]>> {
    const rows = await this.db
      .select({
        variantId: variantOptionValues.variantId,
        name: localizedColumn<string>(
          optionValueTranslations.name,
          optionValues.name,
        ),
      })
      .from(variantOptionValues)
      .innerJoin(
        productVariants,
        eq(productVariants.id, variantOptionValues.variantId),
      )
      .innerJoin(
        optionValues,
        eq(optionValues.id, variantOptionValues.optionValueId),
      )
      .innerJoin(
        productOptionTypes,
        and(
          eq(productOptionTypes.productId, productVariants.productId),
          eq(productOptionTypes.optionTypeId, optionValues.optionTypeId),
        ),
      )
      .leftJoin(
        optionValueTranslations,
        translationJoin(OPTION_VALUE_TRANSLATIONS, optionValues.id, locale),
      )
      .where(
        and(
          inArray(variantOptionValues.variantId, [...variantIds]),
          isNull(optionValues.deletedAt),
        ),
      )
      .orderBy(asc(productOptionTypes.position));
    const result = new Map<string, string[]>();
    for (const { variantId, name } of rows) {
      result.set(variantId, [...(result.get(variantId) ?? []), name]);
    }
    return result;
  }

  /**
   * The photo of each variant: its own first one, else the first of the whole
   * product. Never one of another variant: a red rose must not show for white.
   */
  private async variantImages(
    variants: readonly { id: string; productId: string }[],
    locale: string | null,
  ): Promise<Map<string, StorefrontImage>> {
    const rows = await this.db
      .select({
        productId: productMedia.productId,
        variantId: productMedia.variantId,
        storageKey: productMedia.storageKey,
        width: productMedia.width,
        height: productMedia.height,
        alt: localizedColumn<string | null>(
          productMediaTranslations.alt,
          productMedia.alt,
        ),
      })
      .from(productMedia)
      .leftJoin(
        productMediaTranslations,
        translationJoin(MEDIA_TRANSLATIONS, productMedia.id, locale),
      )
      .where(
        or(
          inArray(
            productMedia.variantId,
            variants.map((v) => v.id),
          ),
          and(
            isNull(productMedia.variantId),
            inArray(productMedia.productId, [
              ...new Set(variants.map((v) => v.productId)),
            ]),
          ),
        ),
      )
      .orderBy(asc(productMedia.position), asc(productMedia.id));
    const result = new Map<string, StorefrontImage>();
    for (const { id, productId } of variants) {
      const photo =
        rows.find((row) => row.variantId === id) ??
        rows.find(
          (row) => row.variantId === null && row.productId === productId,
        );
      if (!photo) continue;
      const { storageKey, width, height, alt } = photo;
      result.set(id, {
        url: this.storage.publicUrl(storageKey),
        width,
        height,
        alt,
      });
    }
    return result;
  }

  /** The first photo of each product (position order), by product id. */
  private async firstImages(
    productIds: readonly string[],
    locale: string | null,
  ): Promise<Map<string, StorefrontImage>> {
    if (!productIds.length) return new Map();
    const rows = await this.db
      .selectDistinctOn([productMedia.productId], {
        productId: productMedia.productId,
        storageKey: productMedia.storageKey,
        width: productMedia.width,
        height: productMedia.height,
        alt: localizedColumn<string | null>(
          productMediaTranslations.alt,
          productMedia.alt,
        ),
      })
      .from(productMedia)
      .leftJoin(
        productMediaTranslations,
        translationJoin(MEDIA_TRANSLATIONS, productMedia.id, locale),
      )
      .where(inArray(productMedia.productId, [...productIds]))
      .orderBy(
        productMedia.productId,
        asc(productMedia.position),
        asc(productMedia.id),
      );
    return new Map(
      rows.map(({ productId, storageKey, ...image }) => [
        productId,
        { ...image, url: this.storage.publicUrl(storageKey) },
      ]),
    );
  }

  private async media(
    productId: string,
    locale: string | null,
  ): Promise<StorefrontMedia[]> {
    const rows = await this.db
      .select({
        id: productMedia.id,
        variantId: productMedia.variantId,
        storageKey: productMedia.storageKey,
        width: productMedia.width,
        height: productMedia.height,
        alt: localizedColumn<string | null>(
          productMediaTranslations.alt,
          productMedia.alt,
        ),
      })
      .from(productMedia)
      .leftJoin(
        productMediaTranslations,
        translationJoin(MEDIA_TRANSLATIONS, productMedia.id, locale),
      )
      .where(eq(productMedia.productId, productId))
      .orderBy(asc(productMedia.position), asc(productMedia.id));
    return rows.map(({ storageKey, ...media }) => ({
      ...media,
      url: this.storage.publicUrl(storageKey),
    }));
  }

  /** Live taxons (of live taxonomies) the product is in. */
  private async productTaxons(
    productId: string,
    locale: string | null,
  ): Promise<StorefrontProductTaxon[]> {
    return this.db
      .select({
        id: taxons.id,
        taxonomyId: taxons.taxonomyId,
        taxonomySlug: taxonomies.slug,
        path: taxons.path,
        name: localizedColumn<string>(taxonTranslations.name, taxons.name),
      })
      .from(productTaxons)
      .innerJoin(taxons, eq(taxons.id, productTaxons.taxonId))
      .innerJoin(taxonomies, eq(taxonomies.id, taxons.taxonomyId))
      .leftJoin(
        taxonTranslations,
        translationJoin(TAXON_TRANSLATIONS, taxons.id, locale),
      )
      .where(
        and(
          eq(productTaxons.productId, productId),
          isNull(taxons.deletedAt),
          isNull(taxonomies.deletedAt),
        ),
      )
      .orderBy(asc(taxonomies.position), asc(taxons.path));
  }
}

const min = (a: bigint, b: bigint) => (b < a ? b : a);
const max = (a: bigint, b: bigint) => (b > a ? b : a);
