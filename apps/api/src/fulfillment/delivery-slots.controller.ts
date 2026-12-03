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
import type { Slot } from './delivery-slots.js';
import { DeliverySlotsService } from './delivery-slots.service.js';
import type { DeliveryScheduleRow } from './fulfillment.schema.js';
import {
  type DeliveryScheduleDto,
  deliveryScheduleSchema,
  type DeliverySlotDto,
  deliverySlotSchema,
  type DeliverySlotsDto,
  deliverySlotsSchema,
  type OverrideSlotCapacityRequest,
  overrideSlotCapacityRequestSchema,
  type ReplaceDeliveryScheduleRequest,
  replaceDeliveryScheduleRequestSchema,
  slotStartParamSchema,
} from './fulfillment.contract.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Delivery schedule and slots of a store (FUL-03). Every staff member reads;
 * owner and admin (`locations:manage`) change the schedule and capacities.
 */
@ApiTags('delivery-slots')
@Controller('locations/:id')
export class DeliverySlotsController {
  constructor(private readonly slots: DeliverySlotsService) {}

  @Get('delivery-schedule')
  @ApiBearerAuth()
  @ApiOperation({
    summary: "The store's weekly delivery schedule",
    description:
      'Delivery windows per ISO weekday in the network time zone, each with a capacity. A store without windows takes courier orders without a time.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: deliveryScheduleSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown location'))
  async schedule(
    @Param('id', { schema: locationIdSchema }) id: string,
  ): Promise<DeliveryScheduleDto> {
    return toScheduleDto(id, await this.slots.schedule(id));
  }

  @Put('delivery-schedule')
  @RequirePermission('locations:manage')
  @ApiOperation({
    summary: "Replace the store's weekly delivery schedule",
    description:
      'Replaces the whole set; an empty list removes the schedule (courier orders then need no slot). At most 12 windows per weekday, no overlap. Placed orders keep their slot.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: deliveryScheduleSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown location'))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The location is a warehouse'))
  async replaceSchedule(
    @Param('id', { schema: locationIdSchema }) id: string,
    @Body({ schema: replaceDeliveryScheduleRequestSchema })
    body: ReplaceDeliveryScheduleRequest,
  ): Promise<DeliveryScheduleDto> {
    return toScheduleDto(
      id,
      await this.slots.replaceSchedule(id, body.windows),
    );
  }

  @Get('delivery-slots')
  @ApiBearerAuth()
  @ApiOperation({
    summary: "The store's upcoming delivery slots",
    description:
      'The next 14 days computed from the schedule, with booked count and capacity (override applied). Slots less than 60 minutes ahead are left out.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: deliverySlotsSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown location'))
  async list(
    @Param('id', { schema: locationIdSchema }) id: string,
  ): Promise<DeliverySlotsDto> {
    return {
      locationId: id,
      slots: (await this.slots.upcoming(id)).map(toSlotDto),
    };
  }

  @Put('delivery-slots/:startsAt')
  @RequirePermission('locations:manage')
  @ApiOperation({
    summary: 'Override the capacity of one delivery slot',
    description:
      "Sets the capacity for one date's window (`0` closes it) or, with `null`, takes the schedule's again. `startsAt` must be the start of a schedule window. Existing bookings are kept; lowering below them just makes the slot full.",
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: deliverySlotSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown location, or no such slot'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The location is a warehouse, or the slot is past',
    ),
  )
  async override(
    @Param('id', { schema: locationIdSchema }) id: string,
    @Param('startsAt', { schema: slotStartParamSchema }) startsAt: string,
    @Body({ schema: overrideSlotCapacityRequestSchema })
    body: OverrideSlotCapacityRequest,
  ): Promise<DeliverySlotDto> {
    return toSlotDto(
      await this.slots.overrideCapacity(id, new Date(startsAt), body.capacity),
    );
  }
}

export function toSlotDto(s: Slot): DeliverySlotDto {
  return {
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    capacity: s.capacity,
    booked: s.booked,
    overridden: s.overridden,
    available: s.available,
  };
}

function toScheduleDto(
  locationId: string,
  rows: readonly DeliveryScheduleRow[],
): DeliveryScheduleDto {
  return {
    locationId,
    windows: rows.map((w) => ({
      id: w.id,
      weekday: w.weekday,
      startsAt: w.startsAt.slice(0, 5),
      endsAt: w.endsAt.slice(0, 5),
      capacity: w.capacity,
    })),
  };
}
