import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import type { WriteOff } from './inventory.schema.js';
import { formatWriteOffNumber } from './write-off-lines.js';
import {
  type CreateWriteOffRequest,
  createWriteOffRequestSchema,
  type ListWriteOffsQuery,
  listWriteOffsQuerySchema,
  type UpdateWriteOffRequest,
  updateWriteOffRequestSchema,
  type WriteOffDto,
  writeOffIdSchema,
  type WriteOffPageDto,
  writeOffPageSchema,
  writeOffSchema,
  writeOffStatusSchema,
} from './write-offs.contract.js';
import {
  WriteOffsService,
  type WriteOffSummaryView,
  type WriteOffView,
} from './write-offs.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Write-offs: a draft is edited, then posted to take pieces off the stock.
 * Florists write off at their own locations; costs are shown only to holders
 * of `inventory:costs`.
 */
@ApiTags('write-offs')
@ApiBearerAuth()
@Controller('write-offs')
export class WriteOffsController {
  constructor(private readonly writeOffs: WriteOffsService) {}

  @Get()
  @RequirePermission('inventory:read')
  @ApiOperation({
    summary: 'Write-offs, newest first',
    description:
      'Cursor page without lines (`itemCount`, `totalCost`); limited to the locations the user works with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: writeOffPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  // Swagger does not expand a query object schema into parameters.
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
    format: 'uuid',
    description: '`nextCursor` of the previous page',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: writeOffStatusSchema.options,
    description: 'Only write-offs in this status',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only write-offs of this location',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listWriteOffsQuerySchema }) query: ListWriteOffsQuery,
  ): Promise<WriteOffPageDto> {
    const page = await this.writeOffs.list(user, query);
    const showCosts = canSeeCosts(user);
    return {
      items: page.items.map((v) => toSummaryDto(v, showCosts)),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':id')
  @RequirePermission('inventory:read')
  @ApiOperation({ summary: 'One write-off with its lines' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: writeOffSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: writeOffIdSchema }) id: string,
  ): Promise<WriteOffDto> {
    return toDto(await this.writeOffs.get(user, id), canSeeCosts(user));
  }

  @Post()
  @RequirePermission('inventory:write_off')
  @ApiOperation({
    summary: 'Draft a write-off',
    description: 'Moves no stock; post the draft to take the pieces off.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: writeOffSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Invalid body, archived location, unknown variant, batch of another location or variant or closed, reason other without a note',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createWriteOffRequestSchema }) body: CreateWriteOffRequest,
  ): Promise<WriteOffDto> {
    return toDto(await this.writeOffs.create(user, body), canSeeCosts(user));
  }

  @Patch(':id')
  @RequirePermission('inventory:write_off')
  @ApiOperation({
    summary: 'Change a draft',
    description:
      '`items` replaces the whole list of lines. Set `note` to `null` to clear it.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: writeOffSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The write-off is not a draft'))
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: writeOffIdSchema }) id: string,
    @Body({ schema: updateWriteOffRequestSchema }) body: UpdateWriteOffRequest,
  ): Promise<WriteOffDto> {
    return toDto(
      await this.writeOffs.update(user, id, body),
      canSeeCosts(user),
    );
  }

  @Post(':id/post')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:write_off')
  @ApiOperation({
    summary: 'Post a draft: take the pieces off the stock',
    description:
      'Writes one `write_off` movement per line; pieces come from the batches FIFO, or from the chosen batch. Posting a posted write-off returns it unchanged.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: writeOffSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Location, a variant or a batch became invalid after the draft was saved',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The write-off is cancelled, or there is not enough stock (insufficient_stock) or not enough in the chosen batch (insufficient_batch_stock)',
    ),
  )
  async post(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: writeOffIdSchema }) id: string,
  ): Promise<WriteOffDto> {
    return toDto(await this.writeOffs.post(user, id), canSeeCosts(user));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:write_off')
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: writeOffSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The write-off is posted'))
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: writeOffIdSchema }) id: string,
  ): Promise<WriteOffDto> {
    return toDto(await this.writeOffs.cancel(user, id), canSeeCosts(user));
  }
}

function canSeeCosts(user: AuthenticatedUser): boolean {
  return user.permissions.includes('inventory:costs');
}

function money(value: bigint | null, showCosts: boolean): string | null {
  return showCosts && value !== null ? toMoney(value) : null;
}

function toHeader(writeOff: WriteOff, showCosts: boolean) {
  return {
    id: writeOff.id,
    number: formatWriteOffNumber(writeOff.number),
    status: writeOff.status,
    locationId: writeOff.locationId,
    note: writeOff.note,
    totalCost: money(writeOff.totalCost, showCosts),
    createdBy: writeOff.createdBy,
    postedBy: writeOff.postedBy,
    postedAt: writeOff.postedAt?.toISOString() ?? null,
    cancelledAt: writeOff.cancelledAt?.toISOString() ?? null,
    createdAt: writeOff.createdAt.toISOString(),
    updatedAt: writeOff.updatedAt.toISOString(),
  };
}

function toSummaryDto(view: WriteOffSummaryView, showCosts: boolean) {
  return {
    ...toHeader(view.writeOff, showCosts),
    itemCount: view.itemCount,
  };
}

function toDto(view: WriteOffView, showCosts: boolean): WriteOffDto {
  return {
    ...toHeader(view.writeOff, showCosts),
    items: view.items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: item.qty,
      reason: item.reason,
      batchId: item.batchId,
      movementId: item.movementId,
      cost: money(item.cost, showCosts),
      batches: item.batches.map((b) => ({
        batchId: b.batchId,
        qty: b.qty,
        receivedAt: b.receivedAt.toISOString(),
        unitCost: money(b.unitCost, showCosts),
      })),
    })),
  };
}
