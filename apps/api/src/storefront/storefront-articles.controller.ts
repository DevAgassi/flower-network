import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { storefrontSlugSchema } from '../catalog/storefront.contract.js';
import { StorefrontCatalogService } from '../catalog/storefront.service.js';
import {
  type StorefrontArticleDto,
  type StorefrontArticlePageDto,
  storefrontArticlePageSchema,
  storefrontArticleSchema,
  type StorefrontArticlesQuery,
  storefrontArticlesQuerySchema,
  type StorefrontTopicsDto,
  storefrontTopicsSchema,
} from '../content/articles.contract.js';
import {
  MAX_ARTICLE_LINKS,
  type StorefrontPageQuery,
  storefrontPageQuerySchema,
} from '../content/content.contract.js';
import { LiveArticlesService } from '../content/live-articles.service.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Published articles, their rubrics and tags (CNT-04). */
@ApiTags('storefront')
@Controller('storefront')
export class StorefrontArticlesController {
  constructor(
    private readonly articles: LiveArticlesService,
    private readonly catalog: StorefrontCatalogService,
  ) {}

  @Get('articles')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Published articles, the latest first',
    description:
      'Public. By the time an article first became live. The filters narrow together; an unknown rubric, tag, category or product finds nothing.',
  })
  @ApiQuery(localeApiQuery)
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
    description: '`nextCursor` of the previous page',
  })
  @ApiQuery({
    name: 'rubric',
    required: false,
    type: String,
    description: 'Address of a rubric',
  })
  @ApiQuery({
    name: 'tag',
    required: false,
    type: String,
    description: 'Address of a tag',
  })
  @ApiQuery({
    name: 'taxonId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only articles about this category itself',
  })
  @ApiQuery({
    name: 'productId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only articles about this product',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontArticlePageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async list(
    @Query({ schema: storefrontArticlesQuerySchema })
    query: StorefrontArticlesQuery,
  ): Promise<StorefrontArticlePageDto> {
    const { items, nextCursor } = await this.articles.list(query);
    return {
      items: items.map((item) => ({
        ...item,
        publishedAt: item.publishedAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      nextCursor,
    };
  }

  @Get('articles/:slug')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'One published article by its address',
    description:
      'Public. A draft, an article before its time and an unpublished one are 404.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontArticleSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async article(
    @Param('slug', { schema: storefrontSlugSchema }) slug: string,
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontArticleDto> {
    const { productIds, ...article } = await this.articles.get(
      slug,
      query.locale,
    );
    const { items } = await this.catalog.listProducts(
      { locale: query.locale, limit: MAX_ARTICLE_LINKS },
      { productIds },
    );
    return {
      ...article,
      publishedAt: article.publishedAt.toISOString(),
      updatedAt: article.updatedAt.toISOString(),
      products: items
        .toSorted((a, b) => productIds.indexOf(a.id) - productIds.indexOf(b.id))
        .map((item) => ({
          ...item,
          priceMin: toMoney(item.priceMin),
          priceMax: toMoney(item.priceMax),
        })),
    };
  }

  @Get('topics')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Rubrics and tags that have published articles',
    description: 'Public. With the number of articles in each.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontTopicsSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async topics(
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontTopicsDto> {
    return this.articles.topics(query.locale);
  }
}
