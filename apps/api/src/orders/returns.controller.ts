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
import { formatReturnNumber } from './return-plan.js';
import {
  type CreateReturnRequest,
  createReturnRequestSchema,
  type ListReturnsQuery,
  listReturnsQuerySchema,
  type ReturnAuthorizationDto,
  type ReturnAuthorizationPageDto,
  returnAuthorizationPageSchema,
  returnAuthorizationSchema,
  returnAuthorizationStateSchema,
  returnIdSchema,
  type UpdateReturnRequest,
  updateReturnRequestSchema,
  type WaiveReturnRefundRequest,
  waiveReturnRefundRequestSchema,
} from './returns.contract.js';
import {
  ReturnsService,
  type ReturnSummaryView,
  type ReturnView,
} from './returns.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Returns (ORD-04): record what comes back from an order, then receive it.
 * Florists work at their own locations; costs are shown only to holders of
 * `inventory:costs`.
 */
@ApiTags('returns')
@ApiBearerAuth()
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'Returns, newest first',
    description:
      'Cursor page without items (`itemCount`, `totalCost`); limited to the locations the user works with.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: returnAuthorizationPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(HttpStatus.FORBIDDEN, 'The location is not one of the user'),
  )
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
    name: 'state',
    required: false,
    enum: returnAuthorizationStateSchema.options,
    description: 'Only returns in this state',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only returns of this location',
  })
  @ApiQuery({
    name: 'orderNumber',
    required: false,
    type: String,
    description: 'Only returns of this order, e.g. `R123456789`',
  })
  @ApiQuery({
    name: 'refundDue',
    required: false,
    enum: ['true', 'false'],
    description:
      '`true`: only received returns awaiting a refund (not closed without one, something due, the order still holds money)',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listReturnsQuerySchema }) query: ListReturnsQuery,
  ): Promise<ReturnAuthorizationPageDto> {
    const page = await this.returns.list(user, query);
    const showCosts = canSeeCosts(user);
    return {
      items: page.items.map((v) => toSummaryDto(v, showCosts)),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':id')
  @RequirePermission('orders:read')
  @ApiOperation({ summary: 'One return with its items' })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: returnAuthorizationSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: returnIdSchema }) id: string,
  ): Promise<ReturnAuthorizationDto> {
    return toDto(await this.returns.get(user, id), canSeeCosts(user));
  }

  @Post()
  @RequirePermission('orders:return')
  @ApiOperation({
    summary: 'Authorize a return of an order',
    description:
      'Moves no stock; receive the return when the goods are back. The order must be `in_delivery` or `completed`.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: returnAuthorizationSchema,
  })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Invalid body, unknown order, archived location, a line that is not of the order, restock of a kit or custom bouquet (not_restockable), reason other without a note',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The order is not returnable (order_not_returnable), a line has no sale record (no_sale_record), or more pieces than are open (return_qty_exceeded)',
    ),
  )
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createReturnRequestSchema }) body: CreateReturnRequest,
  ): Promise<ReturnAuthorizationDto> {
    return toDto(await this.returns.create(user, body), canSeeCosts(user));
  }

  @Patch(':id')
  @RequirePermission('orders:return')
  @ApiOperation({
    summary: 'Change an authorized return',
    description:
      '`items` replaces the whole list of items. Set `note` to `null` to clear it.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: returnAuthorizationSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The return is not authorized, the order is not returnable, a line has no sale record (no_sale_record), or more pieces than are open',
    ),
  )
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: returnIdSchema }) id: string,
    @Body({ schema: updateReturnRequestSchema }) body: UpdateReturnRequest,
  ): Promise<ReturnAuthorizationDto> {
    return toDto(await this.returns.update(user, id, body), canSeeCosts(user));
  }

  @Post(':id/receive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('orders:return')
  @ApiOperation({
    summary: 'Receive a return: the goods are back',
    description:
      'Posts the stock movements, fixes the costs and moves the order to `returned` when every piece is back. Receiving a received return returns it unchanged.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: returnAuthorizationSchema,
  })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'The order location is archived, or an item is not valid any more',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The return is cancelled, the order is not returnable, a line has no sale record (no_sale_record), or another return took the pieces',
    ),
  )
  async receive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: returnIdSchema }) id: string,
  ): Promise<ReturnAuthorizationDto> {
    return toDto(await this.returns.receive(user, id), canSeeCosts(user));
  }

  @Post(':id/waive-refund')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('payments:refund')
  @ApiOperation({
    summary: 'Close a received return without a refund',
    description:
      'Takes the return off the queue of returns awaiting a refund; a refund is still allowed later. Repeating it returns the return unchanged (the first note stays).',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: returnAuthorizationSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'No note, or a note too long'))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(HttpStatus.FORBIDDEN, 'No refund permission, or another store'),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The return is not received (return_not_received), or nothing is left to refund (nothing_to_refund)',
    ),
  )
  async waiveRefund(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: returnIdSchema }) id: string,
    @Body({ schema: waiveReturnRefundRequestSchema })
    body: WaiveReturnRefundRequest,
  ): Promise<ReturnAuthorizationDto> {
    return toDto(
      await this.returns.waiveRefund(user, id, body.note),
      canSeeCosts(user),
    );
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('orders:return')
  @ApiOperation({
    summary: 'Cancel an authorized return',
    description: 'Cancelling a cancelled return returns it unchanged.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: returnAuthorizationSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The return is received'))
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: returnIdSchema }) id: string,
  ): Promise<ReturnAuthorizationDto> {
    return toDto(await this.returns.cancel(user, id), canSeeCosts(user));
  }
}

function canSeeCosts(user: AuthenticatedUser): boolean {
  return user.permissions.includes('inventory:costs');
}

function money(value: bigint | null, showCosts: boolean): string | null {
  return showCosts && value !== null ? toMoney(value) : null;
}

function toHeader(
  view: Pick<
    ReturnView,
    'ret' | 'orderNumber' | 'refundDue' | 'refundWaivedByName'
  >,
  showCosts: boolean,
) {
  const { ret, orderNumber, refundDue } = view;
  return {
    id: ret.id,
    number: formatReturnNumber(ret.number),
    state: ret.state,
    orderNumber,
    locationId: ret.locationId,
    reason: ret.reason,
    note: ret.note,
    totalCost: money(ret.totalCost, showCosts),
    createdBy: ret.createdBy,
    receivedBy: ret.receivedBy,
    receivedAt: ret.receivedAt?.toISOString() ?? null,
    cancelledAt: ret.cancelledAt?.toISOString() ?? null,
    refundValue: toMoney(ret.refundValue),
    refunded: toMoney(ret.refunded),
    refundDue: toMoney(refundDue),
    refundWaivedAt: ret.refundWaivedAt?.toISOString() ?? null,
    refundWaivedBy: ret.refundWaivedBy
      ? { id: ret.refundWaivedBy, name: view.refundWaivedByName ?? '' }
      : null,
    refundWaiveNote: ret.refundWaiveNote,
    createdAt: ret.createdAt.toISOString(),
    updatedAt: ret.updatedAt.toISOString(),
  };
}

function toSummaryDto(view: ReturnSummaryView, showCosts: boolean) {
  return {
    ...toHeader(view, showCosts),
    itemCount: view.itemCount,
  };
}

function toDto(view: ReturnView, showCosts: boolean): ReturnAuthorizationDto {
  return {
    ...toHeader(view, showCosts),
    items: view.items.map((item) => ({
      id: item.id,
      orderItemId: item.orderItemId,
      kind: item.kind,
      productName: item.productName,
      sku: item.sku,
      qty: item.qty,
      decision: item.decision,
      cost: money(item.cost, showCosts),
    })),
  };
}
