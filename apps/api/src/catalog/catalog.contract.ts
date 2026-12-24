import { z } from 'zod';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import {
  translationsPatch,
  translationsView,
} from '../i18n/translations.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { kitType, productStatus } from './catalog.schema.js';

export const productStatusSchema = z.enum(productStatus.enumValues).meta({
  id: 'ProductStatus',
  description: '`draft` is being prepared and not shown to customers',
});

export const kitTypeSchema = z.enum(kitType.enumValues).meta({
  id: 'KitType',
  description:
    '`none` is an ordinary item; `stocked` is a bouquet assembled in advance and holds its own stock; `made_to_order` is assembled for each order and holds no stock',
});

const slug = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase a-z, 0-9 and single hyphens')
  .meta({ example: 'ecuador-rose' });

const sku = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9._-]*$/, 'Letters, digits, . _ -'))
  .meta({ example: 'ROSE-ECU-60', description: 'Stored uppercase' });

const metadataSchema = z.record(z.string(), z.unknown());

// Translations (PLT-16): one schema per shape, shared by the entities with it.
const productTranslations = translationsView(
  ['name', 'description'],
  'ProductTranslation',
);
const productTranslationsPatch = translationsPatch(
  { name: 200, description: 10_000 },
  'ProductTranslationInput',
);
const nameTranslations = translationsView(['name'], 'NameTranslation');
const nameTranslationsPatch = translationsPatch(
  { name: 100 },
  'NameTranslationInput',
);
const TAXON_DESCRIPTION_MAX = 300;
const taxonTranslations = translationsView(
  ['name', 'description'],
  'TaxonTranslation',
);
const taxonTranslationsPatch = translationsPatch(
  { name: 100, description: TAXON_DESCRIPTION_MAX },
  'TaxonTranslationInput',
);
const mediaTranslations = translationsView(['alt'], 'MediaTranslation');
const mediaTranslationsPatch = translationsPatch(
  { alt: 300 },
  'MediaTranslationInput',
);
const metadata = {
  publicMetadata: metadataSchema.meta({
    description: 'Data for the storefront and integrations',
  }),
  privateMetadata: metadataSchema.meta({
    description: 'Internal data, never shown to customers',
  }),
};

/** A selling price: a positive amount in minor units of the network currency. */
const priceInput = moneyInput
  .refine((amount) => amount > 0n, 'A price must be positive')
  .meta({
    description:
      'Selling price per piece: positive integer in minor units of the network currency, as a string',
    example: '12500',
  });

const optionValueIds = z.array(z.uuid()).max(20).meta({
  description:
    'One value of each option type of the product; on update replaces the combination',
});

export const variantComponentSchema = z
  .object({
    variantId: z.uuid(),
    sku: z.string(),
    productName: z.string(),
    qty: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .meta({ description: 'Pieces per kit' }),
  })
  .meta({ id: 'VariantComponent' });

export const variantSchema = z
  .object({
    id: z.uuid(),
    sku: z.string(),
    isMaster: z.boolean(),
    position: z.number().int(),
    optionValueIds: z.array(z.uuid()).meta({
      description:
        'One value per option type of the product, in the product order; empty for the master',
    }),
    kitType: kitTypeSchema,
    price: moneyAmount.nullable().meta({
      description:
        'Selling price per piece in minor units of the network currency; null when not priced. Only sellable variants carry one',
    }),
    components: z.array(variantComponentSchema).meta({
      description:
        'The recipe of a kit, in order; empty when `kitType` is none',
    }),
    ...metadata,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Variant' });

export const productMediaSchema = z
  .object({
    id: z.uuid(),
    url: z.url().meta({
      description: 'Anonymous public URL of the WebP image',
    }),
    width: z.number().int(),
    height: z.number().int(),
    alt: z.string().nullable(),
    variantId: z.uuid().nullable().meta({
      description: 'Variant the photo belongs to; null for the whole product',
    }),
    position: z.number().int().meta({ description: 'Display order, from 0' }),
    translations: mediaTranslations,
  })
  .meta({ id: 'ProductMedia' });

export const productSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    description: z.string().nullable(),
    status: productStatusSchema,
    ...metadata,
    variants: z.array(variantSchema).meta({
      description: 'Master first, then by position',
    }),
    taxonIds: z.array(z.uuid()).meta({
      description: 'Taxons the product is in, across all taxonomies',
    }),
    optionTypeIds: z.array(z.uuid()).meta({
      description: 'Option types the product varies by, in order',
    }),
    media: z.array(productMediaSchema).meta({
      description: 'Photos in display order',
    }),
    sellableVariantIds: z.array(z.uuid()).meta({
      description:
        'What can be sold: the non-master variants, or the master when there are none',
    }),
    translations: productTranslations.optional().meta({
      description:
        'Every stored translation by locale; in responses about one product, not in the list',
    }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Product' });

export const productPageSchema = pageSchema(productSchema, 'ProductPage');

export const listProductsQuerySchema = z.object({
  ...paginationQuery,
  status: productStatusSchema.optional(),
  q: z.string().trim().min(1).max(100).optional().meta({
    description: 'Search in product names and SKUs',
  }),
  taxonId: z.uuid().optional().meta({
    description: 'Only products in this taxon or any of its descendants',
  }),
  kitType: kitTypeSchema.optional().meta({
    description:
      'Only products with at least one live variant of this kit type',
  }),
});

export const productIdSchema = z.uuid();
export const mediaIdSchema = z.uuid();
export const variantIdSchema = z.uuid();

export const createProductRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    slug,
    description: z.string().trim().max(10_000).optional(),
    status: productStatusSchema.default('draft'),
    sku: sku.meta({ description: 'SKU of the master variant' }),
    price: priceInput.optional().meta({
      description:
        'Selling price of the master variant: positive integer in minor units of the network currency, as a string',
    }),
    publicMetadata: metadata.publicMetadata.optional(),
    privateMetadata: metadata.privateMetadata.optional(),
  })
  .meta({ id: 'CreateProductRequest' });

export const updateProductRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    slug,
    description: z.string().trim().max(10_000).nullable(),
    status: productStatusSchema,
    ...metadata,
    translations: productTranslationsPatch,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateProductRequest' });

export const createVariantRequestSchema = z
  .object({
    sku,
    position: z.number().int().min(0).max(10_000).default(0),
    optionValueIds: optionValueIds.optional(),
    price: priceInput.optional(),
    publicMetadata: metadata.publicMetadata.optional(),
    privateMetadata: metadata.privateMetadata.optional(),
  })
  .meta({ id: 'CreateVariantRequest' });

export const updateVariantRequestSchema = z
  .object({
    sku,
    position: z.number().int().min(0).max(10_000),
    optionValueIds,
    price: priceInput.nullable().meta({
      description:
        'New selling price, or null to remove it; only for a sellable variant',
    }),
    ...metadata,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateVariantRequest' });

export const setCompositionRequestSchema = z
  .object({
    kitType: kitTypeSchema,
    components: z
      .array(
        z.object({
          variantId: z.uuid(),
          qty: z.number().int().min(1).max(1000),
        }),
      )
      .max(50)
      .meta({
        description:
          'Replaces the recipe: empty for `none`, 1 to 50 distinct sellable variants that are not kits otherwise',
      }),
  })
  .meta({ id: 'SetCompositionRequest' });

export type ProductDto = z.infer<typeof productSchema>;
export type ProductMediaDto = z.infer<typeof productMediaSchema>;
export type VariantDto = z.infer<typeof variantSchema>;
export type ProductPageDto = z.infer<typeof productPageSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type SetCompositionRequest = z.infer<typeof setCompositionRequestSchema>;
export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;
export type UpdateProductRequest = z.infer<typeof updateProductRequestSchema>;
export type CreateVariantRequest = z.infer<typeof createVariantRequestSchema>;
export type UpdateVariantRequest = z.infer<typeof updateVariantRequestSchema>;

// ---- Taxonomies and taxons (CAT-02) ----

const taxonSlug = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase a-z, 0-9 and single hyphens')
  .meta({ example: 'roses' });

/**
 * Pages of the storefront. A category is `/{locale}/{tree}/{path…}`, so a tree
 * with one of these names could never be opened. A test of the storefront
 * compares the list with its routes.
 */
const STOREFRONT_PAGES = [
  'a',
  'account',
  'cart',
  'checkout',
  'orders',
  'p',
  'products',
  's',
  'stores',
];
const treeSlug = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(
    new RegExp(
      `^(?!(?:${STOREFRONT_PAGES.join('|')})$)[a-z0-9]+(-[a-z0-9]+)*$`,
    ),
    'Lowercase a-z, 0-9 and single hyphens; not the name of a storefront page',
  )
  .meta({
    example: 'categories',
    description: `First part of the category address on the storefront. Not a name of its pages: ${STOREFRONT_PAGES.join(', ')}`,
  });
const position = z.number().int().min(0).max(10_000);

export const taxonomySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    position: z.number().int(),
    translations: nameTranslations,
  })
  .meta({ id: 'Taxonomy', description: 'An independent tree of categories' });

export const taxonPhotoSchema = z
  .object({
    url: z
      .url()
      .meta({ description: 'Anonymous public URL of the WebP image' }),
    width: z.number().int(),
    height: z.number().int(),
  })
  .meta({
    id: 'TaxonPhoto',
    description:
      'Decorative: shown next to the name of the taxon, so it has no alt text',
  });

const taxonDescription = z
  .string()
  .trim()
  .max(TAXON_DESCRIPTION_MAX)
  .nullable()
  .meta({
    description: 'A line of text for the storefront; empty or null = none',
  });

export const taxonSchema = z
  .object({
    id: z.uuid(),
    taxonomyId: z.uuid(),
    parentId: z.uuid().nullable(),
    name: z.string(),
    slug: z.string(),
    path: z.string().meta({
      description: 'Slugs from the top, dot-separated',
      example: 'flowers.roses.ecuador',
    }),
    depth: z.number().int().meta({ description: '1 for a top-level taxon' }),
    position: z.number().int(),
    description: z.string().nullable(),
    photo: taxonPhotoSchema.nullable(),
    translations: taxonTranslations,
  })
  .meta({ id: 'Taxon' });

export const taxonomyIdSchema = z.uuid();
export const taxonIdSchema = z.uuid();

export const createTaxonomyRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: treeSlug,
    position: position.default(0),
  })
  .meta({ id: 'CreateTaxonomyRequest' });

export const updateTaxonomyRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: treeSlug,
    position,
    translations: nameTranslationsPatch,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateTaxonomyRequest' });

export const createTaxonRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: taxonSlug,
    parentId: z.uuid().optional().meta({ description: 'Omit for top level' }),
    position: position.default(0),
    description: taxonDescription.optional(),
  })
  .meta({ id: 'CreateTaxonRequest' });

export const updateTaxonRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: taxonSlug,
    parentId: z.uuid().nullable().meta({
      description:
        'Move under another taxon of the same taxonomy; null = top level',
    }),
    position,
    description: taxonDescription,
    translations: taxonTranslationsPatch,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateTaxonRequest' });

export const setProductTaxonsRequestSchema = z
  .object({
    taxonIds: z.array(z.uuid()).max(100).meta({
      description: "Replaces the product's taxons (any taxonomies)",
    }),
  })
  .meta({ id: 'SetProductTaxonsRequest' });

export type TaxonomyDto = z.infer<typeof taxonomySchema>;
export type TaxonDto = z.infer<typeof taxonSchema>;
export type CreateTaxonomyRequest = z.infer<typeof createTaxonomyRequestSchema>;
export type UpdateTaxonomyRequest = z.infer<typeof updateTaxonomyRequestSchema>;
export type CreateTaxonRequest = z.infer<typeof createTaxonRequestSchema>;
export type UpdateTaxonRequest = z.infer<typeof updateTaxonRequestSchema>;
export type SetProductTaxonsRequest = z.infer<
  typeof setProductTaxonsRequestSchema
>;

// ---- Option types and values (CAT-03) ----

export const optionValueSchema = z
  .object({
    id: z.uuid(),
    optionTypeId: z.uuid(),
    name: z.string(),
    slug: z.string(),
    position: z.number().int(),
    translations: nameTranslations,
  })
  .meta({ id: 'OptionValue', description: 'One choice: 60 cm, M' });

export const optionTypeSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    position: z.number().int(),
    translations: nameTranslations,
    values: z.array(optionValueSchema).meta({ description: 'By position' }),
  })
  .meta({ id: 'OptionType', description: 'An axis a product varies by' });

export const optionTypeIdSchema = z.uuid();
export const optionValueIdSchema = z.uuid();

export const createOptionTypeRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: taxonSlug,
    position: position.default(0),
  })
  .meta({ id: 'CreateOptionTypeRequest' });

export const updateOptionTypeRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: taxonSlug,
    position,
    translations: nameTranslationsPatch,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateOptionTypeRequest' });

export const createOptionValueRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: taxonSlug,
    position: position.default(0),
  })
  .meta({ id: 'CreateOptionValueRequest' });

export const updateOptionValueRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: taxonSlug,
    position,
    translations: nameTranslationsPatch,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateOptionValueRequest' });

export const setProductOptionTypesRequestSchema = z
  .object({
    optionTypeIds: z.array(z.uuid()).max(20).meta({
      description: "Replaces the product's option types; the order is kept",
    }),
  })
  .meta({ id: 'SetProductOptionTypesRequest' });

export type OptionValueDto = z.infer<typeof optionValueSchema>;
export type OptionTypeDto = z.infer<typeof optionTypeSchema>;
export type CreateOptionTypeRequest = z.infer<
  typeof createOptionTypeRequestSchema
>;
export type UpdateOptionTypeRequest = z.infer<
  typeof updateOptionTypeRequestSchema
>;
export type CreateOptionValueRequest = z.infer<
  typeof createOptionValueRequestSchema
>;
export type UpdateOptionValueRequest = z.infer<
  typeof updateOptionValueRequestSchema
>;
export type SetProductOptionTypesRequest = z.infer<
  typeof setProductOptionTypesRequestSchema
>;

/** Text fields of the multipart upload; an empty string means "not given". */
export const uploadMediaFieldsSchema = z.object({
  alt: z
    .string()
    .max(300)
    .transform((v) => v.trim() || undefined)
    .optional(),
  variantId: z
    .union([z.literal('').transform(() => undefined), z.uuid()])
    .optional(),
});
export type UploadMediaFields = z.infer<typeof uploadMediaFieldsSchema>;

export const updateMediaRequestSchema = z
  .object({
    alt: z.string().max(300).nullable().optional().meta({
      description: 'Alt text; null or empty clears it',
    }),
    variantId: z.uuid().nullable().optional().meta({
      description:
        'A live variant of the product, or null for the whole product',
    }),
    translations: mediaTranslationsPatch.optional(),
  })
  .refine(
    (v) =>
      v.alt !== undefined ||
      v.variantId !== undefined ||
      v.translations !== undefined,
    { message: 'Give at least one of alt, variantId, translations' },
  )
  .meta({ id: 'UpdateProductMediaRequest' });
export type UpdateMediaRequest = z.infer<typeof updateMediaRequestSchema>;

export const setMediaOrderRequestSchema = z
  .object({
    mediaIds: z
      .array(z.uuid())
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'mediaIds must be unique',
      })
      .meta({ description: 'Every photo of the product, in the new order' }),
  })
  .meta({ id: 'SetProductMediaOrderRequest' });
export type SetMediaOrderRequest = z.infer<typeof setMediaOrderRequestSchema>;
