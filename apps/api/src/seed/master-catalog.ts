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
} from '../catalog/catalog.contract.js';
import {
  buildCatalog,
  scaleQty,
  type BouquetSize,
  type ProductDraft,
} from './catalog-data.js';
import {
  CATEGORY_TREE,
  OCCASIONS,
  OPTION_TYPES,
  type OptionKey,
} from './catalog-species.js';
import { placeholderPhoto } from './placeholder-photo.js';
import type { ProfileName } from './profiles.js';
import type { Random } from './random.js';
import type { StockableVariant } from './seed-types.js';
import type { SeedServices } from './services.js';

/** option key -> option type id, and "<key>:<value slug>" -> option value id. */
interface OptionIds {
  types: Map<OptionKey, string>;
  values: Map<string, string>;
}

async function createOptions(services: SeedServices): Promise<OptionIds> {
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
    for (const [valuePosition, value] of def.values.entries()) {
      const created = await services.optionTypes.createValue(
        type.id,
        createOptionValueRequestSchema.parse({
          ...value,
          position: valuePosition,
        }),
      );
      ids.values.set(`${def.key}:${value.slug}`, created.id);
    }
  }
  return ids;
}

/** Taxon path (`flowers.roses`, `occasion.birthday`) -> taxon id. */
async function createTaxonomies(
  services: SeedServices,
): Promise<Map<string, string>> {
  const taxons = new Map<string, string>();
  const categories = await services.taxonomy.createTaxonomy(
    createTaxonomyRequestSchema.parse({
      name: 'Категорії',
      slug: 'categories',
      position: 0,
    }),
  );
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
    }
  }
  const occasions = await services.taxonomy.createTaxonomy(
    createTaxonomyRequestSchema.parse({
      name: 'Привід',
      slug: 'occasions',
      position: 1,
    }),
  );
  for (const [position, [name, slug]] of OCCASIONS.entries()) {
    const taxon = await services.taxonomy.createTaxon(
      occasions.id,
      createTaxonRequestSchema.parse({ name, slug, position }),
    );
    taxons.set(`occasion.${slug}`, taxon.id);
  }
  return taxons;
}

export interface CatalogResult {
  variants: StockableVariant[];
  kits: number;
}

/**
 * Option types, taxonomies, products with their variants and, last, the
 * bouquet recipes (they point at other products' variants).
 */
export async function createCatalog(
  services: SeedServices,
  size: ProfileName,
  random: Random,
): Promise<CatalogResult> {
  const options = await createOptions(services);
  const taxons = await createTaxonomies(services);
  const drafts = buildCatalog(size, random);

  const variantIds = new Map<string, string>();
  const productIds = new Map<string, string>();
  const stockable: StockableVariant[] = [];
  for (const draft of drafts) {
    const productId = await createProduct(
      services,
      draft,
      options,
      taxons,
      variantIds,
    );
    productIds.set(draft.sku, productId);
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
  return { variants: stockable, kits };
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
