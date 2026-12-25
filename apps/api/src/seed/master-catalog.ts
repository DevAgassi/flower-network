import {
  createOptionTypeRequestSchema,
  createOptionValueRequestSchema,
  createProductRequestSchema,
  createTaxonRequestSchema,
  createTaxonomyRequestSchema,
  createVariantRequestSchema,
  setCompositionRequestSchema,
  setProductOptionTypesRequestSchema,
  setProductTaxonsRequestSchema,
  updateOptionTypeRequestSchema,
  updateOptionValueRequestSchema,
  updateProductRequestSchema,
  updateTaxonomyRequestSchema,
  updateTaxonRequestSchema,
} from '../catalog/catalog.contract.js';
import {
  buildCatalog,
  scaleQty,
  type BouquetSize,
  type ProductDraft,
} from './catalog-data.js';
import {
  CATEGORY_TREE,
  OCCASION_TEXTS,
  OCCASIONS,
  OPTION_TYPES,
  type OptionKey,
} from './catalog-species.js';
import { placeholderPhoto } from './placeholder-photo.js';
import type { ProfileName } from './profiles.js';
import type { Random } from './random.js';
import type { StockableVariant } from './seed-types.js';
import type { SeedServices } from './services.js';
import {
  humanize,
  OCCASION_TEXTS_EN,
  optionValueNameEn,
  taxonNameEn,
} from './translations-en.js';

/** A `translations` patch with one English name, or none without a locale. */
const englishName = (en: string | null, name: string | null) =>
  en && name ? { translations: { [en]: { name } } } : null;

/** option key -> option type id, and "<key>:<value slug>" -> option value id. */
interface OptionIds {
  types: Map<OptionKey, string>;
  values: Map<string, string>;
}

async function createOptions(
  services: SeedServices,
  en: string | null,
): Promise<OptionIds> {
  const ids: OptionIds = { types: new Map(), values: new Map() };
  for (const [position, def] of OPTION_TYPES.entries()) {
    const type = await services.optionTypes.createType(
      createOptionTypeRequestSchema.parse({
        name: def.name,
        slug: def.slug,
        position,
      }),
    );
    ids.types.set(def.key, type.id);
    const typeEn = englishName(en, humanize(def.slug));
    if (typeEn) {
      await services.optionTypes.updateType(
        type.id,
        updateOptionTypeRequestSchema.parse(typeEn),
      );
    }
    for (const [valuePosition, value] of def.values.entries()) {
      const created = await services.optionTypes.createValue(
        type.id,
        createOptionValueRequestSchema.parse({
          ...value,
          position: valuePosition,
        }),
      );
      ids.values.set(`${def.key}:${value.slug}`, created.id);
      const valueEn = englishName(en, optionValueNameEn(def.slug, value.slug));
      if (valueEn) {
        await services.optionTypes.updateValue(
          created.id,
          updateOptionValueRequestSchema.parse(valueEn),
        );
      }
    }
  }
  return ids;
}

/** Taxon path (`flowers.roses`, `occasion.birthday`) -> taxon id. */
async function createTaxonomies(
  services: SeedServices,
  en: string | null,
  withPhotos: boolean,
): Promise<Map<string, string>> {
  const taxons = new Map<string, string>();
  const translate = async (
    kind: 'taxonomy' | 'taxon',
    id: string,
    name: string,
    description?: string,
  ) => {
    if (!en) return;
    // A locale's object is replaced whole: name and text go together.
    const patch = { translations: { [en]: { name, description } } };
    if (kind === 'taxonomy') {
      await services.taxonomy.updateTaxonomy(
        id,
        updateTaxonomyRequestSchema.parse(englishName(en, name)),
      );
    } else {
      await services.taxonomy.updateTaxon(
        id,
        updateTaxonRequestSchema.parse(patch),
      );
    }
  };
  // The storefront shows photos of the top level only.
  const addPhoto = async (id: string, slug: string) => {
    if (withPhotos) {
      await services.taxonPhotos.set(id, await placeholderPhoto(slug));
    }
  };
  const categories = await services.taxonomy.createTaxonomy(
    createTaxonomyRequestSchema.parse({
      name: 'Категорії',
      slug: 'categories',
      position: 0,
    }),
  );
  await translate('taxonomy', categories.id, 'Categories');
  for (const [position, top] of CATEGORY_TREE.entries()) {
    const parent = await services.taxonomy.createTaxon(
      categories.id,
      createTaxonRequestSchema.parse({
        name: top.name,
        slug: top.slug,
        position,
      }),
    );
    taxons.set(top.slug, parent.id);
    await translate('taxon', parent.id, taxonNameEn(top.slug));
    await addPhoto(parent.id, top.slug);
    for (const [childPosition, [name, slug]] of top.children.entries()) {
      const child = await services.taxonomy.createTaxon(
        categories.id,
        createTaxonRequestSchema.parse({
          name,
          slug,
          parentId: parent.id,
          position: childPosition,
        }),
      );
      taxons.set(`${top.slug}.${slug}`, child.id);
      await translate('taxon', child.id, taxonNameEn(`${top.slug}.${slug}`));
    }
  }
  const occasions = await services.taxonomy.createTaxonomy(
    createTaxonomyRequestSchema.parse({
      name: 'Привід',
      slug: 'occasions',
      position: 1,
    }),
  );
  await translate('taxonomy', occasions.id, 'Occasions');
  for (const [position, [name, slug]] of OCCASIONS.entries()) {
    const taxon = await services.taxonomy.createTaxon(
      occasions.id,
      createTaxonRequestSchema.parse({
        name,
        slug,
        position,
        description: OCCASION_TEXTS[slug],
      }),
    );
    taxons.set(`occasion.${slug}`, taxon.id);
    await translate(
      'taxon',
      taxon.id,
      taxonNameEn(`occasion.${slug}`),
      OCCASION_TEXTS_EN[slug],
    );
    await addPhoto(taxon.id, slug);
  }
  return taxons;
}

export interface CatalogResult {
  variants: StockableVariant[];
  kits: number;
  /** Taxon path (`flowers.roses`) -> taxon id. */
  taxons: Map<string, string>;
  /** Taxon path -> ids of its active products. */
  products: Map<string, string[]>;
}

/**
 * Option types, taxonomies, products with their variants and, last, the
 * bouquet recipes (they point at other products' variants).
 */
export async function createCatalog(
  services: SeedServices,
  size: ProfileName,
  random: Random,
  /** Locale of the English translations (as in LOCALES), or null for none. */
  en: string | null,
): Promise<CatalogResult> {
  const options = await createOptions(services, en);
  const taxons = await createTaxonomies(services, en, size !== 'volume');
  const drafts = buildCatalog(size, random);

  const variantIds = new Map<string, string>();
  const productIds = new Map<string, string>();
  const stockable: StockableVariant[] = [];
  const products = new Map<string, string[]>();
  for (const [index, draft] of drafts.entries()) {
    const productId = await createProduct(
      services,
      draft,
      options,
      taxons,
      variantIds,
    );
    productIds.set(draft.sku, productId);
    if (draft.status === 'active') {
      products.set(draft.taxon, [
        ...(products.get(draft.taxon) ?? []),
        productId,
      ]);
    }
    // Every other product: the rest shows the fallback to the base name.
    const productEn = index % 2 === 0 ? englishName(en, draft.nameEn) : null;
    if (productEn) {
      await services.catalog.update(
        productId,
        updateProductRequestSchema.parse(productEn),
      );
    }
    // One placeholder photo per product; volume skips it (thousands of uploads).
    if (size !== 'volume') {
      await services.media.upload(
        productId,
        await placeholderPhoto(draft.slug),
        {
          alt: draft.name,
        },
      );
    }
    // Kits hold no stock until assembly exists (INV-06); drafts are not in sale.
    if (draft.status !== 'active' || draft.group === 'bouquets') continue;
    for (const variant of draft.variants) {
      stockable.push({
        id: variantIds.get(variant.sku) as string,
        sku: variant.sku,
        group: draft.group,
        baseCost: variant.baseCost,
        perishable: draft.perishable,
        shelfLifeDays: draft.shelfLifeDays,
        popularity: variant.popularity,
      });
    }
  }

  let kits = 0;
  for (const draft of drafts) {
    if (!draft.bouquet) continue;
    for (const variant of draft.variants) {
      const kitSize = variant.options.size as BouquetSize;
      await services.catalog.setComposition(
        productIds.get(draft.sku) as string,
        variantIds.get(variant.sku) as string,
        setCompositionRequestSchema.parse({
          kitType: draft.bouquet.kitType,
          components: draft.bouquet.components.map((c) => ({
            variantId: variantIds.get(c.sku),
            qty: scaleQty(c.qty, kitSize),
          })),
        }),
      );
      kits++;
    }
  }
  return { variants: stockable, kits, taxons, products };
}

async function createProduct(
  services: SeedServices,
  draft: ProductDraft,
  options: OptionIds,
  taxons: Map<string, string>,
  variantIds: Map<string, string>,
): Promise<string> {
  const product = await services.catalog.create(
    createProductRequestSchema.parse({
      name: draft.name,
      slug: draft.slug,
      status: draft.status,
      sku: draft.sku,
      // A simple product sells its master; with options only the variants are priced.
      price: draft.optionKeys.length
        ? undefined
        : draft.variants[0].price?.toString(),
    }),
  );
  if (!draft.optionKeys.length) {
    variantIds.set(draft.sku, product.variants[0].id);
  } else {
    await services.catalog.setOptionTypes(
      product.id,
      setProductOptionTypesRequestSchema.parse({
        optionTypeIds: draft.optionKeys.map((k) => options.types.get(k)),
      }).optionTypeIds,
    );
    for (const [position, variant] of draft.variants.entries()) {
      const added = await services.catalog.addVariant(
        product.id,
        createVariantRequestSchema.parse({
          sku: variant.sku,
          position,
          optionValueIds: draft.optionKeys.map((k) =>
            options.values.get(`${k}:${variant.options[k]}`),
          ),
          price: variant.price?.toString(),
        }),
      );
      variantIds.set(variant.sku, added.id);
    }
  }
  const taxonIds = [
    taxons.get(draft.taxon),
    ...(draft.bouquet?.occasions ?? []).map((o) => taxons.get(`occasion.${o}`)),
  ];
  await services.taxonomy.setProductTaxons(
    product.id,
    setProductTaxonsRequestSchema.parse({ taxonIds }).taxonIds,
  );
  return product.id;
}
