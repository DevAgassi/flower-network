import { Body, Controller, Get, HttpStatus, Param, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission } from '../identity/auth.decorators.js';
import { locationIdSchema } from '../locations/locations.contract.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { DeliveryZonesService } from './delivery-zones.service.js';
import type { DeliveryZoneRow } from './fulfillment.schema.js';
import {
  type DeliveryZonesDto,
  deliveryZonesSchema,
  type ReplaceDeliveryZonesRequest,
  replaceDeliveryZonesRequestSchema,
} from './fulfillment.contract.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Delivery zones of a store (FUL-02, ADR-8). Every staff member reads; owner
 * and admin (`locations:manage`) replace the set.
 */
@ApiTags('delivery-zones')
@Controller('locations/:id/delivery-zones')
export class DeliveryZonesController {
  constructor(private readonly zones: DeliveryZonesService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary: "The store's delivery zones",
    description:
      'Radius bands around the store, smallest first. An address belongs to the smallest zone covering it; a store without zones does not deliver.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: deliveryZonesSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown location'))
  async list(
    @Param('id', { schema: locationIdSchema }) id: string,
  ): Promise<DeliveryZonesDto> {
    return toDto(id, await this.zones.list(id));
  }

  @Put()
  @RequirePermission('locations:manage')
  @ApiOperation({
    summary: "Replace the store's delivery zones",
    description:
      'Replaces the whole set; an empty list stops courier delivery. Radii are unique. Placed orders keep the cost they were placed with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: deliveryZonesSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown location'))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The location is a warehouse'))
  async replace(
    @Param('id', { schema: locationIdSchema }) id: string,
    @Body({ schema: replaceDeliveryZonesRequestSchema })
    body: ReplaceDeliveryZonesRequest,
  ): Promise<DeliveryZonesDto> {
    const rows = await this.zones.replace(
      id,
      body.zones.map((z) => ({
        radiusM: z.radiusM,
        cost: z.cost,
        minOrderTotal: z.minOrderTotal ?? 0n,
      })),
    );
    return toDto(id, rows);
  }
}

function toDto(
  locationId: string,
  rows: readonly DeliveryZoneRow[],
): DeliveryZonesDto {
  return {
    locationId,
    zones: rows.map((z) => ({
      id: z.id,
      radiusM: z.radiusM,
      cost: toMoney(z.cost),
      minOrderTotal: toMoney(z.minOrderTotal),
    })),
  };
}
