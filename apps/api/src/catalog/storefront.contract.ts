import { z } from 'zod';
import { localeQuery } from '../i18n/translations.contract.js';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { kitTypeSchema, taxonPhotoSchema } from './catalog.contract.js';
import { PRODUCT_CURSOR } from './product-cursor.js';

/** Most option values one product filter may name. */
export const MAX_FILTER_OPTION_VALUES = 20;
/** Most taxons one product filter may name, besides the one of the page. */
export const MAX_FILTER_TAXONS = 20;
/** Most variants one `GET /storefront/variants` may name. */
export const MAX_VARIANT_CARDS = 100;
/** Largest page of `GET /storefront/sitemap`. */
export const MAX_SITEMAP_PAGE = 1000;

/** Comma-separated ids, 1 to `max`. */
const idList = (max: number) =>
  z
    .string()
    // Ids are stored lowercase; compare and dedupe them that way.
    .transform((s) => [
      ...new Set(s.split(',').map((id) => id.trim().toLowerCase())),
    ])
    .pipe(z.array(z.uuid()).min(1).max(max))
    .optional();

const productFilters = {
  ...localeQuery,
  taxonId: z.uuid().optional().meta({
    description: 'Only products in this taxon or any of its descendants',
  }),
  taxonIds: idList(MAX_FILTER_TAXONS),
  optionValueIds: idList(MAX_FILTER_OPTION_VALUES),
  q: z.string().trim().min(2).max(100).optional().meta({
    description: 'Search in product names in the requested locale',
  }),
  locationId: z
    .uuid()
    .transform((id) => id.toLowerCase())
    .optional()
    .meta({
      description:
        'Only products with a storefront variant available in this active store',
    }),
  priceFrom: moneyInput.optional(),
  priceTo: moneyInput.optional(),
};

/** Orders of the product list; by price means by the lowest price of a product. */
export const PRODUCT_SORTS = ['newest', 'price_asc', 'price_desc'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

/** `<id>` in the list by age, `<price>_<id>` in a list by price. */
const productCursor = z.string().regex(PRODUCT_CURSOR);

export const storefrontProductsQuerySchema = z
  .object({
    ...paginationQuery,
    ...productFilters,
    sort: z.enum(PRODUCT_SORTS).default('newest'),
    cursor: productCursor.optional(),
  })
  // Of another order it would skip products without a word.
  .refine(
    ({ cursor, sort }) =>
      !cursor || cursor.includes('_') === (sort !== 'newest'),
    { path: ['cursor'], message: 'The cursor belongs to another sort' },
  );
export type StorefrontProductsQuery = z.infer<
  typeof storefrontProductsQuerySchema
>;

/** The filters of the product list, without its paging. */
export const storefrontFiltersQuerySchema = z.object(productFilters);
export type StorefrontFiltersQuery = z.infer<
  typeof storefrontFiltersQuerySchema
>;

const usableValues = z.array(
  z
    .object({
      id: z.uuid(),
      products: z.number().int().min(1).meta({
        description:
          'Products found with this value and the filters of the other groups; every product counts once',
      }),
    })
    .meta({ id: 'StorefrontFilterValue' }),
);

export const storefrontFiltersSchema = z
  .object({
    total: z.number().int().min(0).meta({
      description:
        'Products that match all the filters: the length of the whole list of `GET /storefront/products`',
    }),
    totalInAllStores: z.number().int().min(0).meta({
      description: '`total` as it would be without `locationId`',
    }),
    optionTypeIds: z.array(z.uuid()).meta({
      description:
        'Option types the products of `taxonId` and the search have at all; the other filters do not narrow them',
    }),
    optionValues: usableValues.meta({
      description:
        'Option values that find a product together with the store, the price, the chosen taxons and the chosen values of the other option types',
    }),
    taxonomyIds: z.array(z.uuid()).meta({
      description:
        'Taxonomies the products of `taxonId` and the search belong to at all, like `optionTypeIds`',
    }),
    taxons: usableValues.meta({
      description:
        'Taxons that find a product, in them or below, together with the store, the price, the chosen option values and the chosen taxons of the other taxonomies',
    }),
    locations: usableValues.meta({
      description:
        'Active stores with a product for the chosen option values, taxons and price; the chosen store does not narrow them',
    }),
    priceMin: moneyAmount.nullable().meta({
      description:
        'Lowest price of a variant for the other filters, minor units; the chosen price does not narrow it. Null when they find nothing',
    }),
    priceMax: moneyAmount.nullable().meta({
      description: 'Highest price, like `priceMin`',
    }),
  })
  .meta({ id: 'StorefrontFilters' });
export type StorefrontFiltersDto = z.infer<typeof storefrontFiltersSchema>;

export const storefrontLocaleQuerySchema = z.object(localeQuery);
export type StorefrontLocaleQuery = z.infer<typeof storefrontLocaleQuerySchema>;

/** Looser than the rule for new slugs: an address nobody has is a 404. PostgreSQL refuses a NUL. */
export const storefrontSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^\P{Cc}*$/u, 'Control characters are not allowed');

export const sitemapQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SITEMAP_PAGE)
    .default(MAX_SITEMAP_PAGE),
  cursor: paginationQuery.cursor,
});
export type SitemapQuery = z.infer<typeof sitemapQuerySchema>;

const imageFields = {
  url: z.url().meta({ description: 'Anonymous public URL of the WebP image' }),
  width: z.number().int(),
  height: z.number().int(),
  alt: z.string().nullable(),
};

export const storefrontImageSchema = z
  .object(imageFields)
  .meta({ id: 'StorefrontImage' });

export const storefrontProductCardSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    image: storefrontImageSchema.nullable().meta({
      description: 'The first photo; null when the product has none',
    }),
    priceMin: moneyAmount.meta({
      description: 'Lowest price of its variants, minor units',
    }),
    priceMax: moneyAmount.meta({
      description: 'Highest price of its variants, minor units',
    }),
  })
  .meta({ id: 'StorefrontProductCard' });

export const storefrontVariantsQuerySchema = z.object({
  ...localeQuery,
  ids: idList(MAX_VARIANT_CARDS).unwrap(),
});
export type StorefrontVariantsQuery = z.infer<
  typeof storefrontVariantsQuerySchema
>;

export const storefrontVariantListSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.uuid(),
            productSlug: z.string().nullable().meta({
              description:
                'The page of the product; null when the storefront has none (withdrawn from sale, deleted)',
            }),
            productName: z.string(),
            options: z.array(z.string()).meta({
              description:
                'Names of its option values, in the order of the option types of the product',
            }),
            image: storefrontImageSchema.nullable().meta({
              description:
                'The first photo of the variant, else of the whole product; never of another variant',
            }),
          })
          .meta({ id: 'StorefrontVariantCard' }),
      )
      .meta({ description: 'In no particular order; unknown ids are absent' }),
  })
  .meta({ id: 'StorefrontVariantList' });
export type StorefrontVariantListDto = z.infer<
  typeof storefrontVariantListSchema
>;

export const storefrontProductPageSchema = pageSchema(
  storefrontProductCardSchema,
  'StorefrontProductPage',
  productCursor,
);

const optionValueSchema = z
  .object({ id: z.uuid(), slug: z.string(), name: z.string() })
  .meta({ id: 'StorefrontOptionValue' });

export const storefrontOptionTypeSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    values: z
      .array(optionValueSchema)
      .meta({ description: 'In position order' }),
  })
  .meta({ id: 'StorefrontOptionType' });

export const storefrontOptionTypeListSchema = z
  .object({ items: z.array(storefrontOptionTypeSchema) })
  .meta({ id: 'StorefrontOptionTypeList' });

const componentSchema = z
  .object({
    name: z.string(),
    options: z.array(z.string()).meta({
      description:
        'Names of its option values, in the order of its option types',
    }),
    qty: z.number().int().meta({ description: 'Pieces in one bouquet' }),
  })
  .meta({ id: 'StorefrontComponent' });

export const storefrontProductSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    media: z
      .array(
        z
          .object({
            id: z.uuid(),
            ...imageFields,
            variantId: z.uuid().nullable().meta({
              description:
                'Variant the photo belongs to; null for the whole product',
            }),
          })
          .meta({ id: 'StorefrontMedia' }),
      )
      .meta({ description: 'Photos in display order' }),
    optionTypes: z.array(storefrontOptionTypeSchema).meta({
      description:
        'Option types the product varies by, in order, each with only the values its variants use',
    }),
    variants: z
      .array(
        z
          .object({
            id: z.uuid(),
            sku: z.string(),
            kitType: kitTypeSchema,
            optionValueIds: z.array(z.uuid()).meta({
              description:
                'One value per option type, in the order of `optionTypes`; empty when the product has none',
            }),
            price: moneyAmount.meta({
              description: 'Selling price per piece, minor units',
            }),
            components: z.array(componentSchema).meta({
              description:
                'What a bouquet is made of, in recipe order; empty when the variant is not a kit',
            }),
          })
          .meta({ id: 'StorefrontVariant' }),
      )
      .meta({ description: 'Variants a customer can buy, by position' }),
    taxons: z
      .array(
        z
          .object({
            id: z.uuid(),
            taxonomyId: z.uuid(),
            taxonomySlug: z.string(),
            path: z.string().meta({
              description: 'Slugs from the top joined by dots',
              example: 'flowers.roses',
            }),
            name: z.string(),
          })
          .meta({ id: 'StorefrontProductTaxon' }),
      )
      .meta({ description: 'Taxons the product is in, for breadcrumbs' }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'StorefrontProduct' });

export const storefrontTaxonomyListSchema = z
  .object({
    items: z.array(
      z
        .object({
          id: z.uuid(),
          slug: z.string(),
          name: z.string(),
          taxons: z
            .array(
              z
                .object({
                  id: z.uuid(),
                  parentId: z.uuid().nullable(),
                  slug: z.string(),
                  path: z.string().meta({
                    description: 'Slugs from the top joined by dots',
                    example: 'flowers.roses',
                  }),
                  name: z.string(),
                  description: z.string().nullable(),
                  photo: taxonPhotoSchema.nullable(),
                  position: z.number().int(),
                  depth: z.number().int().meta({ description: 'From 1' }),
                })
                .meta({ id: 'StorefrontTaxon' }),
            )
            .meta({
              description:
                'Depth-first: parent before children, siblings by position',
            }),
        })
        .meta({ id: 'StorefrontTaxonomy' }),
    ),
  })
  .meta({ id: 'StorefrontTaxonomyList' });

export const sitemapPageSchema = pageSchema(
  z
    .object({ id: z.uuid(), slug: z.string(), updatedAt: z.iso.datetime() })
    .meta({ id: 'SitemapProduct' }),
  'SitemapPage',
);

export type StorefrontProductPageDto = z.infer<
  typeof storefrontProductPageSchema
>;
export type StorefrontProductDto = z.infer<typeof storefrontProductSchema>;
export type StorefrontTaxonomyListDto = z.infer<
  typeof storefrontTaxonomyListSchema
>;
export type StorefrontOptionTypeListDto = z.infer<
  typeof storefrontOptionTypeListSchema
>;
export type SitemapPageDto = z.infer<typeof sitemapPageSchema>;
