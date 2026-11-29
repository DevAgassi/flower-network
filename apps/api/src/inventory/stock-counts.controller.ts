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
import { difference, formatStockCountNumber } from './count-lines.js';
import type { StockCount } from './inventory.schema.js';
import {
  type CreateStockCountRequest,
  createStockCountRequestSchema,
  type ListStockCountsQuery,
  listStockCountsQuerySchema,
  type StockCountDto,
  stockCountIdSchema,
  type StockCountPageDto,
  stockCountPageSchema,
  stockCountSchema,
  stockCountStatusSchema,
  type UpdateStockCountRequest,
  updateStockCountRequestSchema,
} from './stock-counts.contract.js';
import {
  StockCountsService,
  type StockCountSummaryView,
  type StockCountView,
} from './stock-counts.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Stock counts: a draft records what staff counted, posting corrects the stock
 * by the difference. Florists count at their own locations; costs are shown
 * only to holders of `inventory:costs`.
 */
@ApiTags('stock-counts')
@ApiBearerAuth()
@Controller('stock-counts')
export class StockCountsController {
  constructor(private readonly counts: StockCountsService) {}

  @Get()
  @RequirePermission('inventory:read')
  @ApiOperation({
    summary: 'Stock counts, newest first',
    description:
      'Cursor page without lines (`itemCount`, costs); limited to the locations the user works with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockCountPageSchema })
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
    enum: stockCountStatusSchema.options,
    description: 'Only stock counts in this status',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only stock counts of this location',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listStockCountsQuerySchema }) query: ListStockCountsQuery,
  ): Promise<StockCountPageDto> {
    const page = await this.counts.list(user, query);
    const showCosts = canSeeCosts(user);
    return {
      items: page.items.map((v) => toSummaryDto(v, showCosts)),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':id')
  @RequirePermission('inventory:read')
  @ApiOperation({ summary: 'One stock count with its lines' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockCountSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockCountIdSchema }) id: string,
  ): Promise<StockCountDto> {
    return toDto(await this.counts.get(user, id), canSeeCosts(user));
  }

  @Post()
  @RequirePermission('inventory:count')
  @ApiOperation({
    summary: 'Draft a stock count',
    description:
      'Reads the current stock of each listed variant as `expectedQty`; moves no stock. Variants not listed are not touched.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: stockCountSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Invalid body, duplicate variant, archived location, unknown variant',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createStockCountRequestSchema })
    body: CreateStockCountRequest,
  ): Promise<StockCountDto> {
    return toDto(await this.counts.create(user, body), canSeeCosts(user));
  }

  @Patch(':id')
  @RequirePermission('inventory:count')
  @ApiOperation({
    summary: 'Change a draft',
    description:
      '`items` replaces the whole list of lines and reads `expectedQty` again; so does a new `locationId` for the stored lines. Set `note` to `null` to clear it.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockCountSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The stock count is not a draft'))
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockCountIdSchema }) id: string,
    @Body({ schema: updateStockCountRequestSchema })
    body: UpdateStockCountRequest,
  ): Promise<StockCountDto> {
    return toDto(await this.counts.update(user, id, body), canSeeCosts(user));
  }

  @Post(':id/post')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:count')
  @ApiOperation({
    summary: 'Post a draft: correct the stock by the differences',
    description:
      'Writes one `count_adjustment` movement per line whose `countedQty` differs from `expectedQty`, with the difference as quantity. A shortage takes pieces FIFO; found pieces form a batch with the cost and date of the latest batch. Posting a posted count returns it unchanged.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockCountSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Location or a variant became invalid after the draft was saved',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The stock count is cancelled, or the stock is too low for a shortage (insufficient_stock)',
    ),
  )
  async post(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockCountIdSchema }) id: string,
  ): Promise<StockCountDto> {
    return toDto(await this.counts.post(user, id), canSeeCosts(user));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:count')
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockCountSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The stock count is posted'))
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockCountIdSchema }) id: string,
  ): Promise<StockCountDto> {
    return toDto(await this.counts.cancel(user, id), canSeeCosts(user));
  }
}

function canSeeCosts(user: AuthenticatedUser): boolean {
  return user.permissions.includes('inventory:costs');
}

function money(value: bigint | null, showCosts: boolean): string | null {
  return showCosts && value !== null ? toMoney(value) : null;
}

function toHeader(count: StockCount, showCosts: boolean) {
  return {
    id: count.id,
    number: formatStockCountNumber(count.number),
    status: count.status,
    locationId: count.locationId,
    note: count.note,
    countedAt: count.countedAt.toISOString(),
    shortageCost: money(count.shortageCost, showCosts),
    surplusCost: money(count.surplusCost, showCosts),
    createdBy: count.createdBy,
    postedBy: count.postedBy,
    postedAt: count.postedAt?.toISOString() ?? null,
    cancelledAt: count.cancelledAt?.toISOString() ?? null,
    createdAt: count.createdAt.toISOString(),
    updatedAt: count.updatedAt.toISOString(),
  };
}

function toSummaryDto(view: StockCountSummaryView, showCosts: boolean) {
  return {
    ...toHeader(view.count, showCosts),
    itemCount: view.itemCount,
  };
}

function toDto(view: StockCountView, showCosts: boolean): StockCountDto {
  return {
    ...toHeader(view.count, showCosts),
    items: view.items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      expectedQty: item.expectedQty,
      countedQty: item.countedQty,
      differenceQty: difference(item),
      reason: item.reason,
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
