import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CatalogService } from '../catalog/catalog.service.js';
import { Public } from '../identity/auth.decorators.js';
import { LocationsService } from '../locations/locations.service.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import {
  type AvailabilityDto,
  type AvailabilityQuery,
  availabilityQuerySchema,
  availabilitySchema,
  MAX_AVAILABILITY_VARIANTS,
} from './availability.contract.js';
import { AvailabilityService } from './availability.service.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Public: what the stores of the network can sell right now. */
@ApiTags('inventory')
@Controller('availability')
export class AvailabilityController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly catalog: CatalogService,
    private readonly locations: LocationsService,
  ) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Availability of variants in the active stores',
    description:
      'Public. Only storefront-visible variants (live, sellable, of an active product) are answered; other ids are silently left out. Warehouses and archived locations never appear. A `made_to_order` bouquet shows how many the flowers of the store can make.',
  })
  @ApiQuery({
    name: 'variantIds',
    required: true,
    type: String,
    description: `Comma-separated variant uuids, 1–${MAX_AVAILABILITY_VARIANTS}; duplicates are collapsed`,
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only this store; 404 when it is not an active store',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: availabilitySchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  async get(
    @Query({ schema: availabilityQuerySchema }) query: AvailabilityQuery,
  ): Promise<AvailabilityDto> {
    const storeIds = await this.locations.activeStoreIds(query.locationId);
    const visible = await this.catalog.storefrontVisible(query.variantIds);
    const variantIds = query.variantIds.filter((id) => visible.has(id));
    const qty = await this.availability.available(variantIds, storeIds);
    const ordered = [...storeIds].sort();
    return {
      items: variantIds.map((variantId) => ({
        variantId,
        locations: ordered.flatMap((locationId) => {
          const availableQty = qty.get(variantId)?.get(locationId) ?? 0;
          return availableQty > 0 ? [{ locationId, availableQty }] : [];
        }),
      })),
    };
  }
}
