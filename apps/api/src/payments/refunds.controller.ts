import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { IdempotencyKey } from '../openapi/idempotency-key.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { orderNumberSchema } from '../orders/orders.contract.js';
import {
  type CreateRefundRequest,
  createRefundRequestSchema,
  formatRefundNumber,
  type ListRefundsQuery,
  listRefundsQuerySchema,
  type OrderRefundsDto,
  orderRefundsSchema,
  type RefundDto,
  refundIdSchema,
  type RefundPageDto,
  refundPageSchema,
  refundSchema,
  refundStateSchema,
  type ResolveRefundRequest,
  resolveRefundRequestSchema,
} from './refunds.contract.js';
import {
  type RefundablePayment,
  type RefundView,
  RefundsService,
} from './refunds.service.js';
import { formatReturnNumber } from '../orders/return-plan.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Refunds (PAY-03): money back for a completed payment. Only owner and admin
 * refund (`payments:refund`); everyone with `orders:read` sees refunds of
 * their stores.
 */
@ApiTags('refunds')
@ApiBearerAuth()
@Controller()
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Post('orders/:number/refunds')
  @RequirePermission('payments:refund')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'A UUID per refund dialog, kept across retries. A repeat returns the first refund (also a pending one) and never calls the provider again; the key of another order or payment is `409`',
  })
  @ApiOperation({
    summary: 'Refund a payment of an order',
    description:
      "Sends money back for one completed payment, the way it came: an online payment through its provider, a counter payment at the counter inside the store's open cash shift (a cash refund cannot exceed the expected cash and lowers it). Every reason has its own limit, checked under the order lock against pending and completed refunds: `return` needs a received return of the order (`returnId`), `order_cancelled` a cancelled or expired order, `overpayment` a payment above the total, `compensation` a completed or returned order and a note. A refusal is `409` with a code (`refund_limit_exceeded` with `refundable`, `order_not_refundable`, `payment_not_refundable`, `return_not_received`). A provider that answers `failed` gives `201` with state `failed`; one that does not answer gives `502` with code `refund_outcome_unknown` and the `refundId`: the refund stays `pending` and counts against the limits until it is resolved.",
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: refundSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Missing key, unknown payment or return, a return or note missing for the reason',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      'No `payments:refund` or no access to the store',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown order'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`refund_limit_exceeded` (with `refundable`), `order_not_refundable`, `payment_not_refundable`, `return_not_received`, `refund_unavailable`, `shift_not_open`, `cash_rounds_to_zero` (a cash refund that rounds to 0 at the counter), `insufficient_cash` (the cash payout, rounded to the step of the shift, exceeds `expectedCash`), or `idempotency_key_reused`',
    ),
  )
  @ApiResponse(
    error(
      HttpStatus.BAD_GATEWAY,
      '`refund_outcome_unknown`: the provider did not answer; the refund is pending (`refundId`)',
    ),
  )
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
    @IdempotencyKey() key: string,
    @Body({ schema: createRefundRequestSchema }) body: CreateRefundRequest,
  ): Promise<RefundDto> {
    const refund = await this.refunds.create(user, number, key, body);
    return toRefundDto(await this.refunds.get(user, refund.id));
  }

  @Get('orders/:number/refunds')
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'Refunds of an order and what is left to refund',
    description:
      "The order's refunds, oldest first, and its payments with what was refunded, what is left (`refundable`) and the limit per reason (`limits`; null when the reason is not allowed now).",
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: orderRefundsSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async forOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
  ): Promise<OrderRefundsDto> {
    const result = await this.refunds.listForOrder(user, number);
    return {
      refunds: result.refunds.map(toRefundDto),
      payments: result.payments.map(toRefundablePaymentDto),
    };
  }

  @Get('refunds')
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'Refunds, newest first',
    description: 'Cursor page; limited to the stores the user works with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: refundPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'The store is not one of the user'))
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
    enum: refundStateSchema.options,
    description: 'Only refunds in this state (`pending`: waiting for a person)',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only refunds of orders of this store',
  })
  @ApiQuery({
    name: 'orderNumber',
    required: false,
    type: String,
    description: 'Only refunds of this order, e.g. `R123456789`',
  })
  @ApiQuery({
    name: 'returnId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only refunds of this return',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listRefundsQuerySchema }) query: ListRefundsQuery,
  ): Promise<RefundPageDto> {
    const page = await this.refunds.list(user, query);
    return {
      items: page.items.map(toRefundDto),
      nextCursor: page.nextCursor,
    };
  }

  @Get('refunds/:id')
  @RequirePermission('orders:read')
  @ApiOperation({ summary: 'One refund' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: refundSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: refundIdSchema }) id: string,
  ): Promise<RefundDto> {
    return toRefundDto(await this.refunds.get(user, id));
  }

  @Post('refunds/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('payments:refund')
  @ApiOperation({
    summary: 'Resolve a pending refund',
    description:
      "For a refund the provider did not answer: after checking the provider's merchant cabinet, a person records whether the money went back (`completed`, the order moves like for any completed refund) or not (`failed`, the limit is free again). Works once: a refund that is not pending is `409` with code `refund_not_pending`.",
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: refundSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(HttpStatus.CONFLICT, '`refund_not_pending`: it was settled already'),
  )
  async resolve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: refundIdSchema }) id: string,
    @Body({ schema: resolveRefundRequestSchema }) body: ResolveRefundRequest,
  ): Promise<RefundDto> {
    const refund = await this.refunds.resolve(user, id, body);
    return toRefundDto(await this.refunds.get(user, refund.id));
  }
}

function toRefundDto({
  refund,
  orderNumber,
  paymentMethod,
  returnNumber,
  createdBy,
  resolvedBy,
}: RefundView): RefundDto {
  return {
    id: refund.id,
    number: formatRefundNumber(refund.number),
    orderId: refund.orderId,
    orderNumber,
    locationId: refund.locationId,
    paymentId: refund.paymentId,
    paymentMethod,
    provider: refund.provider,
    amount: toMoney(refund.amount),
    cashRounding: toMoney(refund.cashRounding),
    reason: refund.reason,
    note: refund.note,
    state: refund.state,
    returnId: refund.returnAuthorizationId,
    returnNumber:
      returnNumber === null ? null : formatReturnNumber(returnNumber),
    failureReason: refund.failureReason,
    resolutionNote: refund.resolutionNote,
    createdBy,
    resolvedBy,
    createdAt: refund.createdAt.toISOString(),
    settledAt: refund.settledAt?.toISOString() ?? null,
  };
}

function toRefundablePaymentDto({
  payment,
  refunded,
  refundable,
  limits,
}: RefundablePayment): OrderRefundsDto['payments'][number] {
  const money = (v: bigint | null) => (v === null ? null : toMoney(v));
  return {
    id: payment.id,
    method: payment.method,
    provider: payment.provider,
    state: payment.state,
    amount: toMoney(payment.amount),
    refunded: toMoney(refunded),
    refundable: toMoney(refundable),
    limits: {
      return: money(limits.return),
      order_cancelled: money(limits.order_cancelled),
      overpayment: money(limits.overpayment),
      compensation: money(limits.compensation),
    },
  };
}
