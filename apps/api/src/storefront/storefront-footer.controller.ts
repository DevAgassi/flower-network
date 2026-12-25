import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type StorefrontFooterDto,
  storefrontFooterSchema,
  type StorefrontPageQuery,
  storefrontPageQuerySchema,
} from '../content/content.contract.js';
import { HolidaysService } from '../content/holidays.service.js';
import { LiveCardsService } from '../content/live-cards.service.js';
import { LivePagesService } from '../content/live-pages.service.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

/** Links every page of the storefront shows at its end (CNT-03). */
@ApiTags('storefront')
@Controller('storefront/footer')
export class StorefrontFooterController {
  constructor(
    private readonly pages: LivePagesService,
    private readonly cards: LiveCardsService,
    private readonly holidays: HolidaysService,
  ) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Content pages and lists linked in the footer',
    description:
      'Public. Only live pages, in the order staff gave them, and lists that are not empty.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontFooterSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  async footer(
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontFooterDto> {
    const [items, blog, news, holidays] = await Promise.all([
      this.pages.footer(query.locale),
      this.cards.any('article'),
      this.cards.any('news'),
      this.holidays.any(),
    ]);
    const sections: StorefrontFooterDto['sections'] = [];
    if (blog) sections.push('blog');
    if (news) sections.push('news');
    if (holidays) sections.push('holidays');
    return { items, sections };
  }
}
