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
import type { StockTransfer } from './inventory.schema.js';
import {
  type CloseStockTransferRequest,
  closeStockTransferRequestSchema,
  type CreateStockTransferRequest,
  createStockTransferRequestSchema,
  type ListStockTransfersQuery,
  listStockTransfersQuerySchema,
  type ReceiveStockTransferRequest,
  receiveStockTransferRequestSchema,
  type StockTransferDto,
  stockTransferIdSchema,
  type StockTransferPageDto,
  stockTransferPageSchema,
  stockTransferSchema,
  stockTransferStatusSchema,
  type UpdateStockTransferRequest,
  updateStockTransferRequestSchema,
} from './stock-transfers.contract.js';
import {
  StockTransfersService,
  type StockTransferSummaryView,
  type StockTransferView,
} from './stock-transfers.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Stock transfers between locations: draft, ship (pieces in transit),
 * receive (with a count), review a loss. Costs are shown only to holders of
 * `inventory:costs`.
 */
@ApiTags('stock-transfers')
@ApiBearerAuth()
@Controller('stock-transfers')
export class StockTransfersController {
  constructor(private readonly transfers: StockTransfersService) {}

  @Get()
  @RequirePermission('inventory:read')
  @ApiOperation({
    summary: 'Stock transfers, newest first',
    description:
      'Cursor page without lines (`itemCount`, `lossCost`); limited to transfers where the user works at the sender or the receiver. `status=shipped` is the goods in transit, `status=received` the loss review queue.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: stockTransferPageSchema,
  })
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
    enum: stockTransferStatusSchema.options,
    description: 'Only transfers in this status',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only transfers sent from or to this location',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listStockTransfersQuerySchema })
    query: ListStockTransfersQuery,
  ): Promise<StockTransferPageDto> {
    const page = await this.transfers.list(user, query);
    const showCosts = canSeeCosts(user);
    return {
      items: page.items.map((v) => toSummaryDto(v, showCosts)),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':id')
  @RequirePermission('inventory:read')
  @ApiOperation({ summary: 'One transfer with its lines' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockTransferSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockTransferIdSchema }) id: string,
  ): Promise<StockTransferDto> {
    return toDto(await this.transfers.get(user, id), canSeeCosts(user));
  }

  @Post()
  @RequirePermission('inventory:transfer')
  @ApiOperation({
    summary: 'Draft a transfer',
    description: 'Moves no stock; ship the draft to send the pieces.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: stockTransferSchema,
  })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Invalid body, same sender and receiver, archived location, unknown variant',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(HttpStatus.FORBIDDEN, 'The user does not work at the sender'),
  )
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createStockTransferRequestSchema })
    body: CreateStockTransferRequest,
  ): Promise<StockTransferDto> {
    return toDto(await this.transfers.create(user, body), canSeeCosts(user));
  }

  @Patch(':id')
  @RequirePermission('inventory:transfer')
  @ApiOperation({
    summary: 'Change a draft',
    description:
      '`items` replaces the whole list of lines. Set `note` to `null` to clear it.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockTransferSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The transfer is not a draft'))
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockTransferIdSchema }) id: string,
    @Body({ schema: updateStockTransferRequestSchema })
    body: UpdateStockTransferRequest,
  ): Promise<StockTransferDto> {
    return toDto(
      await this.transfers.update(user, id, body),
      canSeeCosts(user),
    );
  }

  @Post(':id/ship')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:transfer')
  @ApiOperation({
    summary: 'Ship a draft: take the pieces off the sender',
    description:
      'Writes one `transfer_out` movement per line, FIFO. The pieces are then in transit: in no location stock. Shipping a shipped transfer returns it unchanged.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockTransferSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'A location was archived or a variant became invalid after the draft was saved',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(HttpStatus.FORBIDDEN, 'The user does not work at the sender'),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The transfer is cancelled, or the sender has not enough stock (insufficient_stock)',
    ),
  )
  async ship(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockTransferIdSchema }) id: string,
  ): Promise<StockTransferDto> {
    return toDto(await this.transfers.ship(user, id), canSeeCosts(user));
  }

  @Post(':id/receive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:transfer')
  @ApiOperation({
    summary: 'Receive a shipped transfer with the counted pieces',
    description:
      'List every line once with `qtyReceived` (0 to the quantity sent). The receiver gets the pieces with the sender batch dates and costs; a shortfall is booked as `transfer_loss` and leaves the transfer `received` for review, otherwise it is `closed`. Receiving a received or closed transfer returns it unchanged. Allowed into an archived location.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockTransferSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'A line is missing or unknown, or more pieces were received than sent',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(HttpStatus.FORBIDDEN, 'The user does not work at the receiver'),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(HttpStatus.CONFLICT, 'The transfer is a draft or cancelled'),
  )
  async receive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockTransferIdSchema }) id: string,
    @Body({ schema: receiveStockTransferRequestSchema })
    body: ReceiveStockTransferRequest,
  ): Promise<StockTransferDto> {
    return toDto(
      await this.transfers.receive(user, id, body),
      canSeeCosts(user),
    );
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:transfer_close')
  @ApiOperation({
    summary: 'Close a received transfer after reviewing its loss',
    description:
      'Moves no stock. Closing a closed transfer returns it unchanged.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockTransferSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      'No permission, or the user works at neither end',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(HttpStatus.CONFLICT, 'The transfer is not received yet or cancelled'),
  )
  async close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockTransferIdSchema }) id: string,
    @Body({ schema: closeStockTransferRequestSchema })
    body: CloseStockTransferRequest,
  ): Promise<StockTransferDto> {
    return toDto(await this.transfers.close(user, id, body), canSeeCosts(user));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:transfer')
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: stockTransferSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The transfer is shipped'))
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: stockTransferIdSchema }) id: string,
  ): Promise<StockTransferDto> {
    return toDto(await this.transfers.cancel(user, id), canSeeCosts(user));
  }
}

function canSeeCosts(user: AuthenticatedUser): boolean {
  return user.permissions.includes('inventory:costs');
}

function money(value: bigint | null, showCosts: boolean): string | null {
  return showCosts && value !== null ? toMoney(value) : null;
}

function toHeader(transfer: StockTransfer, showCosts: boolean) {
  return {
    id: transfer.id,
    number: `TR-${transfer.number}`,
    status: transfer.status,
    fromLocationId: transfer.fromLocationId,
    toLocationId: transfer.toLocationId,
    note: transfer.note,
    lossCost: money(transfer.lossCost, showCosts),
    createdBy: transfer.createdBy,
    shippedBy: transfer.shippedBy,
    shippedAt: transfer.shippedAt?.toISOString() ?? null,
    receivedBy: transfer.receivedBy,
    receivedAt: transfer.receivedAt?.toISOString() ?? null,
    closedBy: transfer.closedBy,
    closedAt: transfer.closedAt?.toISOString() ?? null,
    closeNote: transfer.closeNote,
    cancelledAt: transfer.cancelledAt?.toISOString() ?? null,
    createdAt: transfer.createdAt.toISOString(),
    updatedAt: transfer.updatedAt.toISOString(),
  };
}

function toSummaryDto(view: StockTransferSummaryView, showCosts: boolean) {
  return {
    ...toHeader(view.transfer, showCosts),
    itemCount: view.itemCount,
  };
}

function toDto(view: StockTransferView, showCosts: boolean): StockTransferDto {
  return {
    ...toHeader(view.transfer, showCosts),
    items: view.items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qtySent: item.qtySent,
      qtyReceived: item.qtyReceived,
      qtyLost: item.qtyLost,
      lossCost: money(item.lossCost, showCosts),
      outMovementId: item.outMovementId,
      batches: item.batches.map((b) => ({
        batchId: b.batchId,
        qty: b.qty,
        receivedAt: b.receivedAt.toISOString(),
        unitCost: money(b.unitCost, showCosts),
      })),
    })),
  };
}
