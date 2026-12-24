import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

export const productStatus = pgEnum('product_status', ['draft', 'active']);

/**
 * `none` is an ordinary item; `stocked` is a bouquet assembled in advance
 * (holds its own stock); `made_to_order` is assembled for each order.
 */
export const kitType = pgEnum('kit_type', ['none', 'stocked', 'made_to_order']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
  /** Soft delete (docs/modules/platform/database.md, Conventions): history keeps pointing at deleted rows. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
};

const metadata = {
  publicMetadata: jsonb('public_metadata')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  privateMetadata: jsonb('private_metadata')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
};

/**
 * What a customer sees as one item ("Ecuador rose"). Carts, prices and stock
 * never use products directly — only their variants.
 */
export const products = pgTable(
  'products',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    name: varchar('name', { length: 200 }).notNull(),
    /** URL name for the storefront; unique among not deleted products. */
    slug: varchar('slug', { length: 200 }).notNull(),
    description: text('description'),
    status: productStatus('status').notNull().default('draft'),
    ...metadata,
    ...timestamps,
  },
  (t) => [
    uniqueIndex('products_slug_unique')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    check('products_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

/**
 * One concrete sellable form of a product with its own SKU ("Ecuador rose,
 * 60 cm"). Every product has exactly one master variant; it is sold when the
 * product has no other variants.
 */
export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    /** Stored uppercase: staff type and scan it, case must not matter. */
    sku: varchar('sku', { length: 64 }).notNull(),
    isMaster: boolean('is_master').notNull().default(false),
    position: integer('position').notNull().default(0),
    kitType: kitType('kit_type').notNull().default('none'),
    ...metadata,
    ...timestamps,
  },
  (t) => [
    uniqueIndex('product_variants_sku_unique')
      .on(t.sku)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('product_variants_one_master')
      .on(t.productId)
      .where(sql`${t.isMaster}`),
    index('product_variants_product_id_idx').on(t.productId),
    // Target of the composite foreign key of product_media: a photo can be
    // bound only to a variant of its own product.
    uniqueIndex('product_variants_id_product_id_unique').on(t.id, t.productId),
    check(
      'product_variants_sku_format',
      sql`${t.sku} ~ '^[A-Z0-9][A-Z0-9._-]*$'`,
    ),
  ],
);

/** PostgreSQL `ltree` (extension enabled in migration 0000). */
const ltree = customType<{ data: string }>({ dataType: () => 'ltree' });

/**
 * An independent tree of categories: "Category", "Occasion". A product can be
 * in taxons of several taxonomies at once.
 */
export const taxonomies = pgTable(
  'taxonomies',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    name: varchar('name', { length: 100 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('taxonomies_slug_unique')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    check(
      'taxonomies_slug_format',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
  ],
);

/**
 * A node of a taxonomy. `path` is the materialized path of slugs from the
 * top (`flowers.roses.ecuador`): "everything under Flowers" is
 * `path <@ 'flowers'`, served by the GiST index, no recursion (docs/modules/catalog/taxonomies.md).
 */
export const taxons = pgTable(
  'taxons',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    taxonomyId: uuid('taxonomy_id')
      .notNull()
      .references(() => taxonomies.id),
    /** Null for a top-level taxon. */
    parentId: uuid('parent_id'),
    name: varchar('name', { length: 100 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    path: ltree('path').notNull(),
    /** Order among siblings. */
    position: integer('position').notNull().default(0),
    /** A line of text for the storefront; null = none. */
    description: varchar('description', { length: 300 }),
    ...timestamps,
  },
  (t) => [
    foreignKey({ columns: [t.parentId], foreignColumns: [t.id] }),
    // Unique path per taxonomy = unique slug among siblings.
    uniqueIndex('taxons_path_unique')
      .on(t.taxonomyId, t.path)
      .where(sql`${t.deletedAt} is null`),
    index('taxons_path_gist').using('gist', t.path),
    check('taxons_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('taxons_description_not_blank', sql`btrim(${t.description}) <> ''`),
  ],
);

/**
 * The photo of a taxon, at most one (STF-06). The bytes live in S3 under
 * `storage_key`; a new upload replaces the row and gets a new key. Deleted
 * with its taxon: a soft-deleted taxon has no photo. No alt text: the photo
 * always stands next to the taxon's name (docs/modules/catalog/taxonomies.md).
 */
export const taxonPhotos = pgTable(
  'taxon_photos',
  {
    taxonId: uuid('taxon_id')
      .primaryKey()
      .references(() => taxons.id, { onDelete: 'cascade' }),
    storageKey: varchar('storage_key', { length: 300 }).notNull(),
    contentType: varchar('content_type', { length: 100 }).notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    byteSize: integer('byte_size').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('taxon_photos_storage_key_unique').on(t.storageKey),
    check('taxon_photos_key_format', sql`${t.storageKey} ~ '^media/'`),
    check(
      'taxon_photos_size_positive',
      sql`${t.width} > 0 and ${t.height} > 0 and ${t.byteSize} > 0`,
    ),
  ],
);

/** Which products are in which taxons, with their manual order there. */
export const productTaxons = pgTable(
  'product_taxons',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    taxonId: uuid('taxon_id')
      .notNull()
      .references(() => taxons.id),
    /** Manual order of products inside the taxon; new links go last. */
    position: integer('position').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.taxonId] }),
    index('product_taxons_taxon_id_idx').on(t.taxonId, t.position),
  ],
);

/**
 * An axis a product varies by ("Length", "Size"). Shared across the catalog:
 * defined once, used by many products.
 */
export const optionTypes = pgTable(
  'option_types',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    name: varchar('name', { length: 100 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('option_types_slug_unique')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    check(
      'option_types_slug_format',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
  ],
);

/** One choice of an option type ("60 cm"). */
export const optionValues = pgTable(
  'option_values',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    optionTypeId: uuid('option_type_id')
      .notNull()
      .references(() => optionTypes.id),
    name: varchar('name', { length: 100 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('option_values_type_slug_unique')
      .on(t.optionTypeId, t.slug)
      .where(sql`${t.deletedAt} is null`),
    index('option_values_option_type_id_idx').on(t.optionTypeId),
    check(
      'option_values_slug_format',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
  ],
);

/** Which option types a product varies by, in the order of the choices. */
export const productOptionTypes = pgTable(
  'product_option_types',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    optionTypeId: uuid('option_type_id')
      .notNull()
      .references(() => optionTypes.id),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.optionTypeId] }),
    index('product_option_types_option_type_id_idx').on(t.optionTypeId),
  ],
);

/** The combination of a variant: one value of each option type of its product. */
export const variantOptionValues = pgTable(
  'variant_option_values',
  {
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    optionValueId: uuid('option_value_id')
      .notNull()
      .references(() => optionValues.id),
  },
  (t) => [
    primaryKey({ columns: [t.variantId, t.optionValueId] }),
    index('variant_option_values_option_value_id_idx').on(t.optionValueId),
  ],
);

/**
 * The recipe of a kit: one row per component variant, `qty` pieces each.
 * Rows of a deleted kit stay for history.
 */
export const variantComponents = pgTable(
  'variant_components',
  {
    kitVariantId: uuid('kit_variant_id')
      .notNull()
      .references(() => productVariants.id),
    componentVariantId: uuid('component_variant_id')
      .notNull()
      .references(() => productVariants.id),
    qty: integer('qty').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.kitVariantId, t.componentVariantId] }),
    index('variant_components_component_idx').on(t.componentVariantId),
    check('variant_components_qty_range', sql`${t.qty} between 1 and 1000`),
    check(
      'variant_components_not_self',
      sql`${t.kitVariantId} <> ${t.componentVariantId}`,
    ),
  ],
);

/**
 * The current selling price of a variant, in minor units of the network
 * currency (settings). Only sellable variants carry one; an order line keeps
 * its own snapshot, so there is no history here.
 */
export const prices = pgTable(
  'prices',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('prices_variant_id_unique').on(t.variantId),
    check('prices_amount_positive', sql`${t.amount} > 0`),
  ],
);

/**
 * A photo of a product (CAT-05), optionally bound to one of its variants
 * (`variant_id` null = the whole product). The object lives in S3 under
 * `storage_key`; rows are hard-deleted (nothing in history points at a
 * photo) and the object is removed afterwards through the outbox.
 */
export const productMedia = pgTable(
  'product_media',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    variantId: uuid('variant_id'),
    storageKey: varchar('storage_key', { length: 300 }).notNull(),
    contentType: varchar('content_type', { length: 100 }).notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    byteSize: integer('byte_size').notNull(),
    alt: varchar('alt', { length: 300 }),
    /** Display order; gaps are allowed, ties fall back to the id. */
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // MATCH SIMPLE: not checked while variant_id is null.
    foreignKey({
      name: 'product_media_variant_of_product_fk',
      columns: [t.variantId, t.productId],
      foreignColumns: [productVariants.id, productVariants.productId],
    }),
    uniqueIndex('product_media_storage_key_unique').on(t.storageKey),
    index('product_media_product_id_position_idx').on(t.productId, t.position),
    index('product_media_variant_id_idx').on(t.variantId),
    check('product_media_key_format', sql`${t.storageKey} ~ '^media/'`),
    check(
      'product_media_size_positive',
      sql`${t.width} > 0 and ${t.height} > 0 and ${t.byteSize} > 0`,
    ),
    check('product_media_position_range', sql`${t.position} >= 0`),
  ],
);

// ---- Content translations (PLT-16, ADR-13) ----
// One table per translated entity: the base columns above hold the default
// content, a row here overrides some of its fields in one locale. `locale` is
// spelled as in the API's LOCALES. A row with every translated field null is
// never stored; translations of soft-deleted rows stay with them.

const translationTimestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

const locale = varchar('locale', { length: 35 }).notNull();

export const productTranslations = pgTable(
  'product_translations',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    locale,
    name: varchar('name', { length: 200 }),
    description: text('description'),
    ...translationTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.locale] }),
    check(
      'product_translations_not_empty',
      sql`num_nonnulls(${t.name}, ${t.description}) > 0`,
    ),
    check('product_translations_name_not_blank', sql`btrim(${t.name}) <> ''`),
  ],
);

export const taxonomyTranslations = pgTable(
  'taxonomy_translations',
  {
    taxonomyId: uuid('taxonomy_id')
      .notNull()
      .references(() => taxonomies.id, { onDelete: 'cascade' }),
    locale,
    name: varchar('name', { length: 100 }).notNull(),
    ...translationTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.taxonomyId, t.locale] }),
    check('taxonomy_translations_name_not_blank', sql`btrim(${t.name}) <> ''`),
  ],
);

export const taxonTranslations = pgTable(
  'taxon_translations',
  {
    taxonId: uuid('taxon_id')
      .notNull()
      .references(() => taxons.id, { onDelete: 'cascade' }),
    locale,
    name: varchar('name', { length: 100 }),
    description: varchar('description', { length: 300 }),
    ...translationTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.taxonId, t.locale] }),
    check(
      'taxon_translations_not_empty',
      sql`num_nonnulls(${t.name}, ${t.description}) > 0`,
    ),
    check('taxon_translations_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check(
      'taxon_translations_description_not_blank',
      sql`btrim(${t.description}) <> ''`,
    ),
  ],
);

export const optionTypeTranslations = pgTable(
  'option_type_translations',
  {
    optionTypeId: uuid('option_type_id')
      .notNull()
      .references(() => optionTypes.id, { onDelete: 'cascade' }),
    locale,
    name: varchar('name', { length: 100 }).notNull(),
    ...translationTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.optionTypeId, t.locale] }),
    check(
      'option_type_translations_name_not_blank',
      sql`btrim(${t.name}) <> ''`,
    ),
  ],
);

export const optionValueTranslations = pgTable(
  'option_value_translations',
  {
    optionValueId: uuid('option_value_id')
      .notNull()
      .references(() => optionValues.id, { onDelete: 'cascade' }),
    locale,
    name: varchar('name', { length: 100 }).notNull(),
    ...translationTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.optionValueId, t.locale] }),
    check(
      'option_value_translations_name_not_blank',
      sql`btrim(${t.name}) <> ''`,
    ),
  ],
);

export const productMediaTranslations = pgTable(
  'product_media_translations',
  {
    mediaId: uuid('media_id')
      .notNull()
      .references(() => productMedia.id, { onDelete: 'cascade' }),
    locale,
    alt: varchar('alt', { length: 300 }).notNull(),
    ...translationTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.mediaId, t.locale] }),
    check(
      'product_media_translations_alt_not_blank',
      sql`btrim(${t.alt}) <> ''`,
    ),
  ],
);

export type Product = typeof products.$inferSelect;
export type ProductMedia = typeof productMedia.$inferSelect;
export type ProductVariant = typeof productVariants.$inferSelect;
export type ProductStatus = (typeof productStatus.enumValues)[number];
export type KitType = (typeof kitType.enumValues)[number];
export type Taxonomy = typeof taxonomies.$inferSelect;
export type Taxon = typeof taxons.$inferSelect;
export type OptionType = typeof optionTypes.$inferSelect;
export type OptionValue = typeof optionValues.$inferSelect;
