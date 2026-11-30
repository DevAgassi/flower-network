import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  MAX_FILTER_OPTION_VALUES,
  MAX_SITEMAP_PAGE,
  type SitemapPageDto,
  type SitemapQuery,
  sitemapPageSchema,
  sitemapQuerySchema,
  type StorefrontLocaleQuery,
  type StorefrontOptionTypeListDto,
  type StorefrontProductDto,
  type StorefrontProductPageDto,
  type StorefrontProductsQuery,
  type StorefrontTaxonomyListDto,
  storefrontLocaleQuerySchema,
  storefrontOptionTypeListSchema,
  storefrontProductPageSchema,
  storefrontProductSchema,
  storefrontProductsQuerySchema,
  storefrontSlugSchema,
  storefrontTaxonomyListSchema,
} from './storefront.contract.js';
import { StorefrontCatalogService } from './storefront.service.js';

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

/** Public, read-only catalog for the storefront (STF-01). */
@ApiTags('storefront')
@Controller('storefront')
export class StorefrontController {
  constructor(private readonly storefront: StorefrontCatalogService) {}

  @Get('taxonomies')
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
  @Public()
  @ApiOperation({
    summary: 'Products for the storefront, newest first',
    description: `Public. ${VISIBILITY} Filters combine with AND.`,
  })
  @ApiQuery(localeApiQuery)
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `Page size, 1–${MAX_PAGE_SIZE} (default 50)`,
  })
  @ApiQuery(cursorQuery)
  @ApiQuery({
    name: 'taxonId',
    required: false,
    type: String,
    format: 'uuid',
    description:
      'Only products in this taxon or any of its descendants; 400 when unknown',
  })
  @ApiQuery({
    name: 'optionValueIds',
    required: false,
    type: String,
    description: `Comma-separated option value uuids, 1–${MAX_FILTER_OPTION_VALUES}: the product has one variant with, for every option type named, one of its given values (OR inside a type, AND across types). Unknown or deleted ids are ignored; when all are, nothing matches`,
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description:
      'Search in product names in the requested locale, 2–100 characters',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontProductPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async products(
    @Query({ schema: storefrontProductsQuerySchema })
    query: StorefrontProductsQuery,
  ): Promise<StorefrontProductPageDto> {
    const page = await this.storefront.listProducts(query);
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((item) => ({
        ...item,
        priceMin: toMoney(item.priceMin),
        priceMax: toMoney(item.priceMax),
      })),
    };
  }

  @Get('products/:slug')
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
