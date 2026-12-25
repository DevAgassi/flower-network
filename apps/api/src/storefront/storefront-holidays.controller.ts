import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type StorefrontPageQuery,
  storefrontPageQuerySchema,
} from '../content/content.contract.js';
import {
  type StorefrontHolidayListDto,
  storefrontHolidayListSchema,
} from '../content/holidays.contract.js';
import { HolidaysService } from '../content/holidays.service.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

/** The holiday calendar for visitors (CNT-05). */
@ApiTags('storefront')
@Controller('storefront/holidays')
export class StorefrontHolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Holidays of the next twelve months',
    description:
      'Public. Those of the country of the network, each on its nearest day.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontHolidayListSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  async list(
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontHolidayListDto> {
    return { items: await this.holidays.upcoming(query.locale) };
  }
}
