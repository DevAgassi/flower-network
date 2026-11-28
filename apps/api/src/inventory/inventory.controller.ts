import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  type ListBatchesQuery,
  listBatchesQuerySchema,
  type ListMovementsQuery,
  type ListStockQuery,
  listMovementsQuerySchema,
  listStockQuerySchema,
  locationIdParamSchema,
  type StockBatchPageDto,
  stockBatchPageSchema,
  type StockMovementPageDto,
  type StockPageDto,
  stockMovementPageSchema,
  stockPageSchema,
} from './inventory.contract.js';
import {
  type BatchRow,
  InventoryService,
  type MovementRow,
  type StockRow,
} from './inventory.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Stock and ledger of a location; florists read only their own locations. */
@ApiTags('inventory')
@Controller('locations/:locationId/stock')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly locations: LocationsService,
  ) {}

  @Get()
  @RequirePermission('inventory:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Stock of a location, one page at a time' })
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
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: locationIdParamSchema }) locationId: string,
    @Query({ schema: listStockQuerySchema }) query: ListStockQuery,
  ): Promise<StockPageDto> {
    await this.assertReadable(user, locationId);
    const page = await this.inventory.listStock(locationId, query);
    return { items: page.items.map(toStockDto), nextCursor: page.nextCursor };
  }

  @Get('movements')
  @RequirePermission('inventory:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Stock ledger of a location, newest first, one page at a time',
  })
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
    name: 'variantId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only movements of this variant',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: stockMovementPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async movements(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: locationIdParamSchema }) locationId: string,
    @Query({ schema: listMovementsQuerySchema }) query: ListMovementsQuery,
  ): Promise<StockMovementPageDto> {
    await this.assertReadable(user, locationId);
    const page = await this.inventory.listMovements(locationId, query);
    return {
      items: page.items.map(toMovementDto),
      nextCursor: page.nextCursor,
    };
  }

  @Get('batches')
  @RequirePermission('inventory:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Open stock batches of a location, oldest first (FIFO), one page at a time',
  })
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
    name: 'variantId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only batches of this variant',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockBatchPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async batches(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: locationIdParamSchema }) locationId: string,
    @Query({ schema: listBatchesQuerySchema }) query: ListBatchesQuery,
  ): Promise<StockBatchPageDto> {
    await this.assertReadable(user, locationId);
    const page = await this.inventory.listBatches(locationId, query);
    const showCosts = user.permissions.includes('inventory:costs');
    return {
      items: page.items.map((row) => toBatchDto(row, showCosts)),
      nextCursor: page.nextCursor,
    };
  }

  /** 403 before 404, so ids of other locations are not probed. Archived stay readable. */
  private async assertReadable(
    user: AuthenticatedUser,
    locationId: string,
  ): Promise<void> {
    assertLocationAccess(user, locationId);
    await this.locations.get(locationId);
  }
}

function toStockDto(row: StockRow): StockPageDto['items'][number] {
  return {
    variantId: row.variantId,
    sku: row.sku,
    productId: row.productId,
    productName: row.productName,
    physicalQty: row.physicalQty,
    reservedQty: row.reservedQty,
    availableQty: Math.max(0, row.physicalQty - row.reservedQty),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMovementDto(
  row: MovementRow,
): StockMovementPageDto['items'][number] {
  return {
    id: row.id,
    variantId: row.variantId,
    sku: row.sku,
    productName: row.productName,
    type: row.type,
    qty: row.qty,
    qtyAfter: row.qtyAfter,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    reason: row.reason,
    userId: row.userId,
    createdAt: row.createdAt.toISOString(),
  };
}

function toBatchDto(
  row: BatchRow,
  showCosts: boolean,
): StockBatchPageDto['items'][number] {
  return {
    id: row.id,
    variantId: row.variantId,
    sku: row.sku,
    productName: row.productName,
    receivedAt: row.receivedAt.toISOString(),
    qtyReceived: row.qtyReceived,
    qtyRemaining: row.qtyRemaining,
    unitCost: showCosts ? toMoney(row.unitCost) : null,
    source: { type: row.sourceType, id: row.sourceId },
  };
}
