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
import {
  type CreateGoodsReceiptRequest,
  createGoodsReceiptRequestSchema,
  type GoodsReceiptDto,
  goodsReceiptIdSchema,
  type GoodsReceiptPageDto,
  goodsReceiptPageSchema,
  goodsReceiptSchema,
  goodsReceiptStatusSchema,
  type ListGoodsReceiptsQuery,
  listGoodsReceiptsQuerySchema,
  type UpdateGoodsReceiptRequest,
  updateGoodsReceiptRequestSchema,
} from './goods-receipts.contract.js';
import {
  GoodsReceiptsService,
  type ReceiptSummaryView,
  type ReceiptView,
} from './goods-receipts.service.js';
import { formatReceiptNumber, lineTotal } from './receipt-lines.js';
import type { GoodsReceipt } from './procurement.schema.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Goods receipts: a draft is edited, then posted into stock. Receipts carry
 * purchase prices, so only `procurement:*` holders (owner, admin) use them.
 */
@ApiTags('goods-receipts')
@ApiBearerAuth()
@Controller('goods-receipts')
export class GoodsReceiptsController {
  constructor(private readonly receipts: GoodsReceiptsService) {}

  @Get()
  @RequirePermission('procurement:read')
  @ApiOperation({
    summary: 'Goods receipts, newest first',
    description:
      'Cursor page without lines (`itemCount`, `totalCost`); limited to the locations the user works with.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: goodsReceiptPageSchema,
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
    enum: goodsReceiptStatusSchema.options,
    description: 'Only receipts in this status',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only receipts of this location',
  })
  @ApiQuery({
    name: 'supplierId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only receipts from this supplier',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listGoodsReceiptsQuerySchema })
    query: ListGoodsReceiptsQuery,
  ): Promise<GoodsReceiptPageDto> {
    const page = await this.receipts.list(user, query);
    return { items: page.items.map(toSummaryDto), nextCursor: page.nextCursor };
  }

  @Get(':id')
  @RequirePermission('procurement:read')
  @ApiOperation({ summary: 'One goods receipt with its lines' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: goodsReceiptSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: goodsReceiptIdSchema }) id: string,
  ): Promise<GoodsReceiptDto> {
    return toDto(await this.receipts.get(user, id));
  }

  @Post()
  @RequirePermission('procurement:manage')
  @ApiOperation({
    summary: 'Draft a goods receipt',
    description:
      'Moves no stock; post the draft to put the goods on the shelf.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: goodsReceiptSchema,
  })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Invalid body, archived supplier or location, variant that cannot hold stock, future receivedAt',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createGoodsReceiptRequestSchema })
    body: CreateGoodsReceiptRequest,
  ): Promise<GoodsReceiptDto> {
    return toDto(await this.receipts.create(user, body));
  }

  @Patch(':id')
  @RequirePermission('procurement:manage')
  @ApiOperation({
    summary: 'Change a draft',
    description:
      '`items` replaces the whole list of lines. Set an optional field to `null` to clear it.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: goodsReceiptSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The receipt is not a draft'))
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: goodsReceiptIdSchema }) id: string,
    @Body({ schema: updateGoodsReceiptRequestSchema })
    body: UpdateGoodsReceiptRequest,
  ): Promise<GoodsReceiptDto> {
    return toDto(await this.receipts.update(user, id, body));
  }

  @Post(':id/post')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('procurement:manage')
  @ApiOperation({
    summary: 'Post a draft: put the goods on the shelf',
    description:
      'Writes one `receipt` movement and one stock batch per line. Posting a posted receipt returns it unchanged.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: goodsReceiptSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Supplier, location or a variant became invalid after the draft was saved',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The receipt is cancelled'))
  async post(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: goodsReceiptIdSchema }) id: string,
  ): Promise<GoodsReceiptDto> {
    return toDto(await this.receipts.post(user, id));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('procurement:manage')
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: goodsReceiptSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The receipt is posted'))
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: goodsReceiptIdSchema }) id: string,
  ): Promise<GoodsReceiptDto> {
    return toDto(await this.receipts.cancel(user, id));
  }
}

function toHeader(receipt: GoodsReceipt, supplierName: string) {
  return {
    id: receipt.id,
    number: formatReceiptNumber(receipt.number),
    status: receipt.status,
    locationId: receipt.locationId,
    supplier: { id: receipt.supplierId, name: supplierName },
    supplierDocument: receipt.supplierDocument,
    receivedAt: receipt.receivedAt?.toISOString() ?? null,
    note: receipt.note,
    totalCost: toMoney(receipt.totalCost),
    createdBy: receipt.createdBy,
    postedBy: receipt.postedBy,
    postedAt: receipt.postedAt?.toISOString() ?? null,
    cancelledAt: receipt.cancelledAt?.toISOString() ?? null,
    createdAt: receipt.createdAt.toISOString(),
    updatedAt: receipt.updatedAt.toISOString(),
  };
}

function toSummaryDto(view: ReceiptSummaryView) {
  return {
    ...toHeader(view.receipt, view.supplierName),
    itemCount: view.itemCount,
  };
}

function toDto(view: ReceiptView): GoodsReceiptDto {
  return {
    ...toHeader(view.receipt, view.supplierName),
    items: view.items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: item.qty,
      unitCost: toMoney(item.unitCost),
      lineTotal: toMoney(lineTotal(item)),
      movementId: item.movementId,
    })),
  };
}
