import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { localeApiQuery, localeQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { z } from 'zod';
import {
  type StorefrontLocationListDto,
  storefrontLocationListSchema,
} from './locations.contract.js';
import { LocationsService } from './locations.service.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const storefrontLocaleQuerySchema = z.object(localeQuery);

/** Public store directory for the storefront (STF-03). */
@ApiTags('storefront')
@Controller('storefront')
export class StorefrontLocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get('locations')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Active stores with hours',
    description:
      'Public. Active stores (never warehouses or archived locations) by name; name and address in the requested locale, hours by weekday.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontLocationListSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  async list(
    @Query({ schema: storefrontLocaleQuerySchema })
    query: z.infer<typeof storefrontLocaleQuerySchema>,
  ): Promise<StorefrontLocationListDto> {
    return { items: await this.locations.storefrontStores(query.locale) };
  }
}
