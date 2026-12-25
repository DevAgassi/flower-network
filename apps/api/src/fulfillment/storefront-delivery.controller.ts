import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { localeApiQuery, localeQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { LocationsService } from '../locations/locations.service.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';
import { DeliveryZonesService } from './delivery-zones.service.js';
import {
  type StorefrontDeliveryZonesDto,
  storefrontDeliveryZonesSchema,
} from './fulfillment.contract.js';

const querySchema = z.object(localeQuery);

/** The delivery price list of the storefront (CNT-03). */
@ApiTags('storefront')
@Controller('storefront/delivery-zones')
export class StorefrontDeliveryController {
  constructor(
    private readonly zones: DeliveryZonesService,
    private readonly locations: LocationsService,
  ) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Delivery prices of the active stores',
    description: 'Public. A store that does not deliver is left out.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontDeliveryZonesSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  async list(
    @Query({ schema: querySchema }) query: z.infer<typeof querySchema>,
  ): Promise<StorefrontDeliveryZonesDto> {
    const stores = await this.locations.storefrontStores(query.locale);
    const zones = await this.zones.ofStores(stores.map((store) => store.id));
    return {
      items: stores.flatMap(({ id, name }) => {
        const own = zones.get(id);
        if (!own) return [];
        return [
          {
            id,
            name,
            zones: own.map(({ radiusM, cost, minOrderTotal }) => ({
              radiusM,
              cost: toMoney(cost),
              minOrderTotal: toMoney(minOrderTotal),
            })),
          },
        ];
      }),
    };
  }
}
