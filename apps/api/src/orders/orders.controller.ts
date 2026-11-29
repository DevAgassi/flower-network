import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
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
import type { Request } from 'express';
import { CART_TOKEN_HEADER, cartTokenSchema } from '../cart/cart.contract.js';
import {
  CurrentUser,
  Public,
  RequirePermission,
} from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  type GuestOrderDto,
  guestOrderSchema,
  type ListOrdersQuery,
  listOrdersQuerySchema,
  ORDER_TOKEN_HEADER,
  orderNumberSchema,
  type OrderPageDto,
  orderPageSchema,
  orderTokenSchema,
  type PlacedOrderDto,
  placedOrderSchema,
  type PlaceOrderRequest,
  placeOrderRequestSchema,
  type StaffOrderDto,
  staffOrderSchema,
} from './orders.contract.js';
import { orderState } from './orders.schema.js';
import { type OrderView, OrdersService } from './orders.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** A token header parsed by `schema`; `400` when missing or malformed. */
function tokenFrom(header: string, schema: typeof cartTokenSchema) {
  return createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
    const value = ctx.switchToHttp().getRequest<Request>().headers[header];
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException(`Missing or malformed ${header} header`);
    }
    return parsed.data;
  });
}

const CartToken = tokenFrom(CART_TOKEN_HEADER, cartTokenSchema);
const OrderToken = tokenFrom(ORDER_TOKEN_HEADER, orderTokenSchema);

/**
 * Orders (ORD-01). Placing and the guest view are public — the cart token or
 * the order token is the credential; staff reads need `orders:read` and are
 * limited to the user's locations.
 */
@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @Public()
  @ApiHeader({
    name: 'X-Cart-Token',
    required: true,
    description: 'The token `POST /cart` returned; also the idempotency key',
  })
  @ApiOperation({
    summary: 'Place the cart as an order',
    description:
      'Public. Re-checks the cart in one transaction, snapshots names, SKUs and prices, and deletes the cart. Idempotent per cart: repeating the call with the same cart token returns the same order. The order token is the guest link; keep it and send it as `X-Order-Token`.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: placedOrderSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(
      HttpStatus.NOT_FOUND,
      'Unknown or expired cart, and no order from it',
    ),
  )
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The cart is not ready; the message lists the issues',
    ),
  )
  async place(
    @CartToken() cartToken: string,
    @Body({ schema: placeOrderRequestSchema }) body: PlaceOrderRequest,
  ): Promise<PlacedOrderDto> {
    const { token, view } = await this.orders.placeFromCart(
      cartToken,
      body.contact,
    );
    return { token, order: toGuestDto(view) };
  }

  // Before `:number`, so `guest` is not read as an order number.
  @Get('guest')
  @Public()
  @ApiHeader({
    name: 'X-Order-Token',
    required: true,
    description: 'The token `POST /orders` returned',
  })
  @ApiOperation({
    summary: 'The order behind a guest token',
    description: 'Public. No contact data: links get forwarded.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: guestOrderSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async guest(@OrderToken() token: string): Promise<GuestOrderDto> {
    return toGuestDto(await this.orders.byToken(token));
  }

  @Get()
  @ApiBearerAuth()
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'Orders, newest first',
    description:
      'Cursor page of summaries; limited to the locations the user works with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: orderPageSchema })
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
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only orders of this store',
  })
  @ApiQuery({
    name: 'state',
    required: false,
    enum: orderState.enumValues,
    description: 'Only orders in this state',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listOrdersQuerySchema }) query: ListOrdersQuery,
  ): Promise<OrderPageDto> {
    const page = await this.orders.list(user, query);
    return {
      items: page.items.map((o) => ({
        number: o.number,
        channel: o.channel,
        state: o.state,
        paymentState: o.paymentState,
        locationId: o.locationId,
        contactName: o.contactName,
        total: toMoney(o.total),
        placedAt: o.placedAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':number')
  @ApiBearerAuth()
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'One order with contact, lines and adjustments',
    description: 'Costs are shown only to holders of `inventory:costs`.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: staffOrderSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
  ): Promise<StaffOrderDto> {
    const view = await this.orders.byNumber(user, number);
    const showCosts = user.permissions.includes('inventory:costs');
    const cost = (v: bigint | null) =>
      showCosts && v !== null ? toMoney(v) : null;
    return {
      ...toGuestDto(view),
      channel: view.order.channel,
      contact: {
        name: view.order.contactName,
        phone: view.order.contactPhone,
        email: view.order.contactEmail,
      },
      items: view.items.map((i) => ({
        ...toItemDto(i),
        unitCost: cost(i.unitCost),
        cost: cost(i.cost),
      })),
    };
  }
}

function toItemDto(i: OrderView['items'][number]) {
  return {
    id: i.id,
    variantId: i.variantId,
    productName: i.productName,
    sku: i.sku,
    qty: i.qty,
    unitPrice: toMoney(i.unitPrice),
    amount: toMoney(i.amount),
    adjustmentTotal: toMoney(i.adjustmentTotal),
    total: toMoney(i.total),
  };
}

function toGuestDto({ order, items, adjustments }: OrderView): GuestOrderDto {
  return {
    number: order.number,
    state: order.state,
    paymentState: order.paymentState,
    locationId: order.locationId,
    placedAt: order.placedAt.toISOString(),
    items: items.map(toItemDto),
    adjustments: adjustments.map((a) => ({
      orderItemId: a.orderItemId,
      sourceType: a.sourceType,
      label: a.label,
      amount: toMoney(a.amount),
    })),
    itemTotal: toMoney(order.itemTotal),
    adjustmentTotal: toMoney(order.adjustmentTotal),
    promoTotal: toMoney(order.promoTotal),
    shipmentTotal: toMoney(order.shipmentTotal),
    total: toMoney(order.total),
    paymentTotal: toMoney(order.paymentTotal),
  };
}
