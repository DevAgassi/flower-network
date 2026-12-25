import {
  applyDecorators,
  BadRequestException,
  Controller,
  Get,
  HttpStatus,
  Param,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  MAX_FILTER_OPTION_VALUES,
  MAX_FILTER_TAXONS,
  MAX_SITEMAP_PAGE,
  MAX_VARIANT_CARDS,
  PRODUCT_SORTS,
  type SitemapPageDto,
  type SitemapQuery,
  sitemapPageSchema,
  sitemapQuerySchema,
  type StorefrontFiltersDto,
  type StorefrontFiltersQuery,
  type StorefrontLocaleQuery,
  type StorefrontOptionTypeListDto,
  type StorefrontProductDto,
  type StorefrontProductPageDto,
  type StorefrontProductsQuery,
  type StorefrontTaxonomyListDto,
  type StorefrontVariantListDto,
  type StorefrontVariantsQuery,
  storefrontFiltersQuerySchema,
  storefrontFiltersSchema,
  storefrontLocaleQuerySchema,
  storefrontOptionTypeListSchema,
  storefrontProductPageSchema,
  storefrontProductSchema,
  storefrontProductsQuerySchema,
  storefrontSlugSchema,
  storefrontTaxonomyListSchema,
  storefrontVariantListSchema,
  storefrontVariantsQuerySchema,
} from '../catalog/storefront.contract.js';
import { StorefrontCatalogService } from '../catalog/storefront.service.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { AvailabilityService } from '../inventory/availability.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const VISIBILITY =
  'Only visible products: live, `active`, with at least one variant a customer can buy (live, sellable, priced).';

const cursorQuery = {
  name: 'cursor',
  required: false,
  type: String,
  format: 'uuid',
  description: '`nextCursor` of the previous page',
} as const;

/** The query parameters of `productFilters`, shared by the list and its filters. */
const ProductFilterQueries = () =>
  applyDecorators(
    ApiQuery(localeApiQuery),
    ApiQuery({
      name: 'taxonId',
      required: false,
      type: String,
      format: 'uuid',
      description:
        'Only products in this taxon or any of its descendants; 400 when unknown',
    }),
    ApiQuery({
      name: 'taxonIds',
      required: false,
      type: String,
      description: `Comma-separated taxon uuids, 1–${MAX_FILTER_TAXONS}, on top of \`taxonId\`: for every taxonomy named, the product is in one of its given taxons or below it (OR inside a taxonomy, AND across taxonomies). Unknown or deleted ids are ignored; when all are, nothing matches`,
    }),
    ApiQuery({
      name: 'optionValueIds',
      required: false,
      type: String,
      description: `Comma-separated option value uuids, 1–${MAX_FILTER_OPTION_VALUES}: the product has one variant with, for every option type named, one of its given values (OR inside a type, AND across types). Unknown or deleted ids are ignored; when all are, nothing matches`,
    }),
    ApiQuery({
      name: 'q',
      required: false,
      type: String,
      description:
        'Search in product names in the requested locale, 2–100 characters',
    }),
    ApiQuery({
      name: 'locationId',
      required: false,
      type: String,
      format: 'uuid',
      description:
        'Only products with a storefront variant available (> 0) in this store; the same variant satisfies `optionValueIds`. 400 when it is not an active store',
    }),
    ApiQuery({
      name: 'priceFrom',
      required: false,
      type: String,
      description:
        'Lowest price in minor units, included; the same variant satisfies the price, `optionValueIds` and `locationId`',
    }),
    ApiQuery({
      name: 'priceTo',
      required: false,
      type: String,
      description:
        'Highest price in minor units, included; below `priceFrom` nothing matches',
    }),
  );

/** Public, read-only catalog for the storefront (STF-01). */
@ApiTags('storefront')
@Controller('storefront')
export class StorefrontController {
  constructor(
    private readonly storefront: StorefrontCatalogService,
    private readonly availability: AvailabilityService,
    private readonly locations: LocationsService,
  ) {}

  @Get('taxonomies')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Category trees',
    description:
      'Public. Every taxonomy in position order with its taxons depth-first; names in the requested locale.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontTaxonomyListSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async taxonomies(
    @Query({ schema: storefrontLocaleQuerySchema })
    query: StorefrontLocaleQuery,
  ): Promise<StorefrontTaxonomyListDto> {
    return { items: await this.storefront.taxonomies(query.locale) };
  }

  @Get('option-types')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Option types and their values',
    description:
      'Public. What products vary by ("Length", "Size"), for the product filter; names in the requested locale.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontOptionTypeListSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async optionTypes(
    @Query({ schema: storefrontLocaleQuerySchema })
    query: StorefrontLocaleQuery,
  ): Promise<StorefrontOptionTypeListDto> {
    return { items: await this.storefront.optionTypes(query.locale) };
  }

  @Get('products')
  @RateLimit(['read', 'search'])
  @Public()
  @ApiOperation({
    summary: 'Products for the storefront',
    description: `Public. ${VISIBILITY} Filters combine with AND.`,
  })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: PRODUCT_SORTS,
    description:
      '`newest` (default), or by the lowest price of the product; equal prices are newest first',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `Page size, 1–${MAX_PAGE_SIZE} (default 50)`,
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description:
      '`nextCursor` of the previous page, opaque; 400 when it comes from another `sort`',
  })
  @ProductFilterQueries()
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontProductPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async products(
    @Query({ schema: storefrontProductsQuerySchema })
    query: StorefrontProductsQuery,
  ): Promise<StorefrontProductPageDto> {
    let variantIds: string[] | undefined;
    if (query.locationId) {
      if (!(await this.locations.isActiveStore(query.locationId))) {
        throw new BadRequestException('locationId is not an active store');
      }
      variantIds = await this.availability.availableVariantIds(
        query.locationId,
      );
    }
    const page = await this.storefront.listProducts(query, { variantIds });
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((item) => ({
        ...item,
        priceMin: toMoney(item.priceMin),
        priceMax: toMoney(item.priceMax),
      })),
    };
  }

  @Get('filters')
  @RateLimit(['read', 'search'])
  @Public()
  @ApiOperation({
    summary: 'Filter values that still find a product',
    description:
      'Public. Takes the filters of `GET /storefront/products` and says which option values, taxons and stores are worth offering next to them, and between which prices the products are; every other value would add nothing or give an empty list.',
  })
  @ProductFilterQueries()
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontFiltersSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async filters(
    @Query({ schema: storefrontFiltersQuerySchema })
    query: StorefrontFiltersQuery,
  ): Promise<StorefrontFiltersDto> {
    const stores = await this.locations.activeStoreIds();
    if (query.locationId && !stores.includes(query.locationId)) {
      throw new BadRequestException('locationId is not an active store');
    }
    const { priceMin, priceMax, ...usable } =
      await this.storefront.usableFilters(
        query,
        await this.availability.availableVariantIdsByLocation(stores),
      );
    return {
      ...usable,
      priceMin: priceMin === null ? null : toMoney(priceMin),
      priceMax: priceMax === null ? null : toMoney(priceMax),
    };
  }

  @Get('variants')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Name, options and photo of the given variants',
    description:
      'Public. What a line of a cart or an order shows next to its own numbers. A variant that is no longer sold is answered too, because such a line may still hold it; no price or stock is given.',
  })
  @ApiQuery(localeApiQuery)
  @ApiQuery({
    name: 'ids',
    required: true,
    type: String,
    description: `Comma-separated variant uuids, 1–${MAX_VARIANT_CARDS}; unknown ones are ignored`,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontVariantListSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async variants(
    @Query({ schema: storefrontVariantsQuerySchema })
    query: StorefrontVariantsQuery,
  ): Promise<StorefrontVariantListDto> {
    return {
      items: await this.storefront.variantCards(query.ids, query.locale),
    };
  }

  @Get('products/:slug')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'One product by its slug',
    description: `Public. ${VISIBILITY} Any other slug is 404.`,
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontProductSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async product(
    @Param('slug', { schema: storefrontSlugSchema }) slug: string,
    @Query({ schema: storefrontLocaleQuerySchema })
    query: StorefrontLocaleQuery,
  ): Promise<StorefrontProductDto> {
    const product = await this.storefront.getProduct(slug, query.locale);
    return {
      ...product,
      variants: product.variants.map((v) => ({
        ...v,
        price: toMoney(v.price),
      })),
      updatedAt: product.updatedAt.toISOString(),
    };
  }

  @Get('sitemap')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Visible products for the sitemap, newest first',
    description: `Public. ${VISIBILITY}`,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `Page size, 1–${MAX_SITEMAP_PAGE} (default ${MAX_SITEMAP_PAGE})`,
  })
  @ApiQuery(cursorQuery)
  @ApiResponse({ status: HttpStatus.OK, standardSchema: sitemapPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async sitemap(
    @Query({ schema: sitemapQuerySchema }) query: SitemapQuery,
  ): Promise<SitemapPageDto> {
    const page = await this.storefront.sitemap(query);
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((p) => ({
        ...p,
        updatedAt: p.updatedAt.toISOString(),
      })),
    };
  }
}
