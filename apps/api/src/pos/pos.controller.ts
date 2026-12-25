import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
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
import { toMoney } from '../openapi/money.contract.js';
import { IdempotencyKey } from '../openapi/idempotency-key.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { toStaffDto } from '../orders/orders.controller.js';
import { toStaffPayment } from '../payments/payments.controller.js';
import {
  type CashOperationDto,
  type CashOperationPageDto,
  type CashOperationRequest,
  cashOperationPageSchema,
  cashOperationRequestSchema,
  cashOperationSchema,
  type CashShiftDto,
  type CashShiftPageDto,
  cashShiftPageSchema,
  cashShiftSchema,
  type CloseShiftRequest,
  closeShiftRequestSchema,
  type CurrentShiftDto,
  currentShiftSchema,
  type DiscountApprovalDto,
  type DiscountApprovalRequest,
  discountApprovalRequestSchema,
  discountApprovalSchema,
  type ListOperationsQuery,
  type ListShiftsQuery,
  listOperationsQuerySchema,
  listShiftsQuerySchema,
  type OpenShiftRequest,
  openShiftRequestSchema,
  type PosHandoverDto,
  type PosHandoverRequest,
  posHandoverRequestSchema,
  posHandoverSchema,
  posLocationIdSchema,
  type PosQueuePageDto,
  type PosQueueQuery,
  posQueuePageSchema,
  posQueueQuerySchema,
  type PosPickupPageDto,
  type PosPickupsQuery,
  pickupNumberSchema,
  posPickupPageSchema,
  posPickupsQuerySchema,
  type PosProductPageDto,
  type PosProductsQuery,
  posProductPageSchema,
  posProductsQuerySchema,
  type PosQuoteDto,
  type PosQuoteRequest,
  posQuoteRequestSchema,
  posQuoteSchema,
  type PosSaleDto,
  type PosSaleRequest,
  posSaleRequestSchema,
  posSaleSchema,
  shiftIdSchema,
} from './pos.contract.js';
import {
  CashShifts,
  type OperationView,
  type ShiftView,
} from './cash-shifts.service.js';
import { PosFeed } from './pos-feed.service.js';
import { PosQueue } from './pos-queue.service.js';
import { PosHandovers } from './pos-handovers.service.js';
import {
  APPROVAL_TTL_MINUTES,
  DiscountApprovals,
} from './discount-approvals.service.js';
import { type PosQuote, PosSales } from './pos-sales.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

function toShiftDto({
  shift,
  openedBy,
  closedBy,
  summary,
}: ShiftView): CashShiftDto {
  return {
    id: shift.id,
    locationId: shift.locationId,
    state: shift.closedAt ? 'closed' : 'open',
    openedAt: shift.openedAt.toISOString(),
    openedBy,
    openingCash: toMoney(shift.openingCash),
    cashRoundingStep: shift.cashRoundingStep,
    closedAt: shift.closedAt?.toISOString() ?? null,
    closedBy,
    countedCash: shift.countedCash === null ? null : toMoney(shift.countedCash),
    closeNote: shift.closeNote,
    summary: {
      cashPayments: {
        count: summary.cashPayments.count,
        amount: toMoney(summary.cashPayments.amount),
      },
      cardPayments: {
        count: summary.cardPayments.count,
        amount: toMoney(summary.cardPayments.amount),
      },
      cashRefunds: {
        count: summary.cashRefunds.count,
        amount: toMoney(summary.cashRefunds.amount),
      },
      cardRefunds: {
        count: summary.cardRefunds.count,
        amount: toMoney(summary.cardRefunds.amount),
      },
      cashIn: toMoney(summary.cashIn),
      cashOut: toMoney(summary.cashOut),
      cashPaymentsRounding: toMoney(summary.cashPaymentsRounding),
      cashRefundsRounding: toMoney(summary.cashRefundsRounding),
      expectedCash: toMoney(summary.expectedCash),
      difference:
        summary.difference === null ? null : toMoney(summary.difference),
    },
  };
}

function toOperationDto({
  operation,
  orderNumber,
  user,
}: OperationView): CashOperationDto {
  return {
    id: operation.id,
    shiftId: operation.shiftId,
    kind: operation.kind,
    method: operation.method,
    amount: toMoney(operation.amount),
    cashRounding: toMoney(operation.cashRounding),
    reason: operation.reason,
    orderId: operation.orderId,
    orderNumber,
    refundId: operation.refundId,
    user,
    createdAt: operation.createdAt.toISOString(),
  };
}

function toQuoteDto({
  ticket: { input, quote, coupon, discountTotal, discountPercent },
  limitPercent,
  approvalRequired,
}: PosQuote): PosQuoteDto {
  const lines = quote.lines.map((l) => ({
    unitPrice: toMoney(l.unitPrice),
    amount: toMoney(l.amount),
    adjustmentTotal: toMoney(l.adjustmentTotal),
    total: toMoney(l.total),
  }));
  return {
    lines: lines.slice(0, input.lines.length),
    bouquets: lines.slice(input.lines.length),
    itemTotal: toMoney(quote.itemTotal),
    feeTotal: toMoney(quote.adjustmentTotal - quote.promoTotal + discountTotal),
    discountTotal: toMoney(discountTotal),
    promoTotal: toMoney(-quote.promoTotal),
    total: toMoney(quote.total),
    coupon,
    discountPercent,
    limitPercent,
    approvalRequired,
  };
}

const CURSOR_QUERY = [
  {
    name: 'limit',
    required: false,
    type: Number,
    description: `Page size, 1–${MAX_PAGE_SIZE} (default 50)`,
  },
  {
    name: 'cursor',
    required: false,
    type: String,
    format: 'uuid',
    description: '`nextCursor` of the previous page',
  },
] as const;

/** The staff POS: quick counter sales and the product search (POS-01). */
@ApiTags('pos')
@Controller('pos')
export class PosController {
  constructor(
    private readonly sales: PosSales,
    private readonly handovers: PosHandovers,
    private readonly shifts: CashShifts,
    private readonly queue: PosQueue,
    private readonly feed: PosFeed,
    private readonly approvals: DiscountApprovals,
  ) {}

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'Totals of a counter ticket before its sale',
    description:
      'The same calculation as `POST /pos/sales`, nothing written: totals per line, florist fees, discounts, the promo code and whether a manager must approve. The base of a line discount is the line with its florist fee, the base of the ticket discount is the lines after their own discounts; a percent rounds half up. Stock is not checked.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: posQuoteSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'Items not for sale (the message names the variants)',
    ),
  )
  async quote(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: posQuoteRequestSchema }) body: PosQuoteRequest,
  ): Promise<PosQuoteDto> {
    return toQuoteDto(await this.sales.quote(user, body));
  }

  @Post('discount-approvals')
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'A manager approves a discount above the limit',
    description: `The manager types their own email and password on the screen of the cashier; no session is opened. The approval is for the signed-in cashier, this store and one sale of at most \`percent\`, and lives ${APPROVAL_TTL_MINUTES} minutes. The manager needs \`pos:discount_any\` and access to the store.`,
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: discountApprovalSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      '`approver_not_recognized` (wrong email or password), `approver_not_allowed` (this colleague may not approve discounts at this store), or the cashier has no access to the store',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  @ApiResponse(
    error(
      HttpStatus.TOO_MANY_REQUESTS,
      'Too many failed attempts for this email or address, counted together with failed sign-ins',
    ),
  )
  async approveDiscount(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: discountApprovalRequestSchema })
    body: DiscountApprovalRequest,
    @Req() request: Request,
  ): Promise<DiscountApprovalDto> {
    const { approval, approverName } = await this.approvals.approve(
      user,
      body,
      request.ip ?? 'unknown',
    );
    return {
      id: approval.id,
      approvedBy: approverName,
      maxPercent: approval.maxPercent,
      expiresAt: approval.expiresAt.toISOString(),
    };
  }

  @Post('sales')
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'A UUID per ticket, kept across retries of that ticket. A repeat returns the first sale (same body) whatever its body says',
  })
  @ApiOperation({
    summary: 'Sell at the counter',
    description:
      'One transaction: an order of channel `pos` with its lines, stock consumed (FIFO cost), a pickup shipment at the store, the counter payment for the whole total, the order `completed` and `paid`, and the payment written to the cash ledger of the open shift of the store (a store without an open shift cannot sell: `409` with code `shift_not_open`; a repeat of an earlier sale is still returned). Sells what the storefront sells (storefront-visible variants with a price). `expectedTotal` is what the customer was shown; a different computed total is `409` with code `pos_total_changed` and the new `total` and `cashDue`, nothing written. A cash sale is rounded to the cash rounding step of the open shift: `expectedCashDue` is the cash due the customer was shown (required for `pos_cash`, forbidden for `pos_card`); the payment keeps the exact total and carries the signed `cashRounding`; a cash total that rounds to 0 is `409 cash_rounds_to_zero`. Discounts, florist fees and the promo code (POS-06) are priced as in `POST /pos/quote`; a discount above the limit needs `approvalId` or the permission `pos:discount_any`. The store must be an active store the user may access.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: posSaleSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      'No access to the store, or `discount_over_limit` (with `discountPercent` and `limitPercent`): no approval, or one that is used, expired, for less, for another cashier or store',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`COUPON_NOT_APPLICABLE` (with `reason`), `pos_total_zero` (discounted to nothing), `shift_not_open` (the store has no open cash shift), `insufficient_stock` (the ledger body), items not for sale (the message names the variants), `pos_total_changed` (with `total` and `cashDue`), `cash_rounds_to_zero` (a cash total that rounds to 0: take the payment by card), or the key was used at another store',
    ),
  )
  async sell(
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() key: string,
    @Body({ schema: posSaleRequestSchema }) body: PosSaleRequest,
  ): Promise<PosSaleDto> {
    const { view, payment } = await this.sales.sell(user, key, body);
    return { ...toStaffDto(view, user), payment: toStaffPayment(payment) };
  }

  @Get('locations/:locationId/products')
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'Products the counter of a store can sell',
    description:
      'Cursor page, newest variants first: storefront-visible variants with a selling price, with the pieces this store can sell now (`availableQty`, 0 is listed). `q` matches the product name or the SKU.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: posProductPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  // Swagger does not expand a query object schema into parameters.
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description:
      'Matches the product name or the SKU, case-insensitive; omit to list everything',
  })
  @ApiQuery({
    name: 'kitType',
    required: false,
    enum: ['none', 'stocked', 'made_to_order'],
    description:
      'Only variants of this kit type; the bouquet builder asks for `none`',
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
  async products(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: posLocationIdSchema }) locationId: string,
    @Query({ schema: posProductsQuerySchema }) query: PosProductsQuery,
  ): Promise<PosProductPageDto> {
    const page = await this.sales.products(user, locationId, query);
    return {
      items: page.items.map((p) => ({ ...p, unitPrice: toMoney(p.unitPrice) })),
      nextCursor: page.nextCursor,
    };
  }

  @Get('locations/:locationId/pickups')
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'Ready pickup orders of a store',
    description:
      'Cursor page, oldest first: orders `ready_for_pickup` at this store, with the buyer, the recipient, the amount still owed (`outstanding`, 0 when paid online) and the pickup deadline. `itemCount` is the number of order lines. `q` matches the order number (prefix), the contact or recipient name (contains) and, with at least 3 digits, the digits of the contact or recipient phone.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: posPickupPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  // Swagger does not expand a query object schema into parameters.
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description:
      'Order number prefix, name, or 3 or more digits of a phone, without letters; case-insensitive; omit to list everything',
  })
  @ApiQuery(CURSOR_QUERY[0])
  @ApiQuery(CURSOR_QUERY[1])
  async pickups(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: posLocationIdSchema }) locationId: string,
    @Query({ schema: posPickupsQuerySchema }) query: PosPickupsQuery,
  ): Promise<PosPickupPageDto> {
    const page = await this.handovers.pickups(user, locationId, query);
    return {
      items: page.items.map(({ id: _id, ...p }) => ({
        ...p,
        total: toMoney(p.total),
        outstanding: toMoney(p.outstanding),
        pickupExpiresAt: p.pickupExpiresAt?.toISOString() ?? null,
        placedAt: p.placedAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Get('locations/:locationId/orders')
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'Online orders to work on at a store',
    description:
      'Cursor page, oldest first: online orders of this store that are `confirmed`, `assembling` or `in_delivery`, with the shipment method, the delivery slot (courier) and the recipient. `itemCount` is the number of order lines. Counter sales and unpaid `placed` orders are not listed. The steps themselves are `POST /orders/{number}/transitions`.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: posQueuePageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  // Swagger does not expand a query object schema into parameters.
  @ApiQuery({
    name: 'state',
    required: false,
    enum: ['confirmed', 'assembling', 'in_delivery'],
    description: 'Only orders in this state; omit for all three',
  })
  @ApiQuery(CURSOR_QUERY[0])
  @ApiQuery(CURSOR_QUERY[1])
  async orderQueue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: posLocationIdSchema }) locationId: string,
    @Query({ schema: posQueueQuerySchema }) query: PosQueueQuery,
  ): Promise<PosQueuePageDto> {
    const page = await this.queue.list(user, locationId, query);
    return {
      items: page.items.map(({ id: _id, ...o }) => ({
        ...o,
        slotStart: o.slotStart?.toISOString() ?? null,
        slotEnd: o.slotEnd?.toISOString() ?? null,
        placedAt: o.placedAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Sse('locations/:locationId/feed')
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'Live feed of order changes of a store',
    description:
      'Server-sent events (`text/event-stream`): `ready` once on connect (refetch the queue: events may have been missed), `order` for every state change of an online order of this store (data: `PosFeedEvent`), `ping` every 25 s. An event is a hint to refetch `GET /pos/locations/{locationId}/orders`, never the data itself. The server ends the stream after 15 minutes; reconnect (the session is checked again).',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'An open `text/event-stream`',
    content: { 'text/event-stream': { schema: { type: 'string' } } },
  })
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  async orderFeed(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: posLocationIdSchema }) locationId: string,
  ): Promise<Observable<MessageEvent>> {
    await this.queue.assertStore(user, locationId);
    return this.feed.open(locationId);
  }

  @Post('pickups/:number/handover')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @RequirePermission('pos:sell')
  @ApiOperation({
    summary: 'Hand over a ready pickup order',
    description:
      'One transaction: an unpaid order is paid at the counter (`payment`: the whole outstanding amount, cash or card, written to the open shift of the store; a cash payment is rounded to the cash rounding step of the shift and `payment.cashDue` is the rounded amount the customer was shown), then the order is `completed` (shipment delivered, stock sold with its cost). An order paid online is handed over without `payment` and without an open shift. Two handovers of one order: the second is `pickup_not_ready`, money is never taken twice.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: posHandoverSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such order'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`pickup_not_ready` (the order is not `ready_for_pickup`, also a repeat), `payment_required` (unpaid, no `payment` in the body), `order_already_paid` (paid, `payment` in the body), `pos_total_changed` (with the outstanding `total` and `cashDue`, nothing written), `cash_rounds_to_zero` (a cash amount that rounds to 0), `shift_not_open` (a payment needs the open shift of the store), `insufficient_stock` (the ledger body)',
    ),
  )
  async handOver(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: pickupNumberSchema }) number: string,
    @Body({ schema: posHandoverRequestSchema }) body: PosHandoverRequest,
  ): Promise<PosHandoverDto> {
    const { view, payment } = await this.handovers.handOver(user, number, body);
    return {
      order: toStaffDto(view, user),
      payment: payment && toStaffPayment(payment),
    };
  }

  @Get('locations/:locationId/shift')
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiOperation({
    summary: 'The open cash shift of a store',
    description:
      '`current` is the open shift with its live totals (the X-report) or null; `lastClosed` is the last closed shift of the store (its counted cash pre-fills the next opening).',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: currentShiftSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  async currentShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: posLocationIdSchema }) locationId: string,
  ): Promise<CurrentShiftDto> {
    const { current, lastClosed } = await this.shifts.current(user, locationId);
    return {
      current: current && toShiftDto(current),
      lastClosed: lastClosed && {
        closedAt: lastClosed.closedAt.toISOString(),
        countedCash: toMoney(lastClosed.countedCash),
      },
    };
  }

  @Post('locations/:locationId/shift')
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiOperation({
    summary: 'Open the cash shift of a store',
    description:
      'Starts the drawer with the counted opening cash. One open shift per store: a second open is `409` with code `shift_already_open` and the open shift id in `shiftId`.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: cashShiftSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`shift_already_open`, `cash_rounding_unsupported` (the fiscal provider cannot register the configured cash rounding step)',
    ),
  )
  async openShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', { schema: posLocationIdSchema }) locationId: string,
    @Body({ schema: openShiftRequestSchema }) body: OpenShiftRequest,
  ): Promise<CashShiftDto> {
    return toShiftDto(
      await this.shifts.open(user, locationId, body.openingCash),
    );
  }

  @Post('shifts/:shiftId/operations')
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'A UUID per dialog, kept across retries. A repeat returns the first operation; a key used in another shift is `409`',
  })
  @ApiOperation({
    summary: 'Cash in or cash out of the drawer',
    description:
      'Cash put into (`cash_in`) or taken out of (`cash_out`) the drawer of an open shift, with a reason. A cash out larger than the expected cash is `409` with code `insufficient_cash`.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: cashOperationSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such shift'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`shift_closed`, `insufficient_cash`, or the key was used in another shift',
    ),
  )
  async addOperation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shiftId', { schema: shiftIdSchema }) shiftId: string,
    @IdempotencyKey() key: string,
    @Body({ schema: cashOperationRequestSchema }) body: CashOperationRequest,
  ): Promise<CashOperationDto> {
    return toOperationDto(
      await this.shifts.addOperation(user, shiftId, key, body),
    );
  }

  @Post('shifts/:shiftId/close')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiOperation({
    summary: 'Close a cash shift',
    description:
      'Stores the expected cash (computed under the shift lock, after sales in flight) and the counted cash; the response is the Z-report. Any user with access to the store may close.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cashShiftSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such shift'))
  @ApiResponse(error(HttpStatus.CONFLICT, '`shift_closed`'))
  async closeShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shiftId', { schema: shiftIdSchema }) shiftId: string,
    @Body({ schema: closeShiftRequestSchema }) body: CloseShiftRequest,
  ): Promise<CashShiftDto> {
    return toShiftDto(await this.shifts.close(user, shiftId, body));
  }

  @Get('shifts')
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiOperation({
    summary: 'Cash shifts, newest first',
    description:
      'Cursor page; limited to the stores the user works with (owner and admin: all).',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cashShiftPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  // Swagger does not expand a query object schema into parameters.
  @ApiQuery(CURSOR_QUERY[0])
  @ApiQuery(CURSOR_QUERY[1])
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only shifts of this store',
  })
  @ApiQuery({
    name: 'state',
    required: false,
    enum: ['open', 'closed'],
    description: 'Only open or only closed shifts',
  })
  async listShifts(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listShiftsQuerySchema }) query: ListShiftsQuery,
  ): Promise<CashShiftPageDto> {
    const page = await this.shifts.list(user, query);
    return { items: page.items.map(toShiftDto), nextCursor: page.nextCursor };
  }

  @Get('shifts/:shiftId')
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiOperation({ summary: 'One cash shift with its totals' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cashShiftSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such shift'))
  async getShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shiftId', { schema: shiftIdSchema }) shiftId: string,
  ): Promise<CashShiftDto> {
    return toShiftDto(await this.shifts.get(user, shiftId));
  }

  @Get('shifts/:shiftId/operations')
  @ApiBearerAuth()
  @RequirePermission('pos:shifts')
  @ApiOperation({
    summary: 'Operations of a cash shift, newest first',
    description:
      'Cursor page: counter payments (with the order number) and cash in / out.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: cashOperationPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such shift'))
  @ApiQuery(CURSOR_QUERY[0])
  @ApiQuery(CURSOR_QUERY[1])
  async shiftOperations(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shiftId', { schema: shiftIdSchema }) shiftId: string,
    @Query({ schema: listOperationsQuerySchema }) query: ListOperationsQuery,
  ): Promise<CashOperationPageDto> {
    const page = await this.shifts.operations(user, shiftId, query);
    return {
      items: page.items.map(toOperationDto),
      nextCursor: page.nextCursor,
    };
  }
}
