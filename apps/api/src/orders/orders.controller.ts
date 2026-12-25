import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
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
import { type CartOwner, Owner } from '../cart/cart-owner.js';
import {
  CurrentUser,
  Public,
  RequirePermission,
} from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import type { AuthenticatedCustomer } from '../customers/authenticated-customer.js';
import {
  CurrentCustomer,
  CustomerAuth,
  OptionalCustomer,
  OptionalCustomerGuard,
} from '../customers/customer.guard.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  type CustomerOrderPageDto,
  customerOrderPageSchema,
  type CustomerOrdersQuery,
  customerOrdersQuerySchema,
  type GuestOrderDto,
  type GuestOrderStatusDto,
  guestOrderStatusSchema,
  type ListOrdersQuery,
  listOrdersQuerySchema,
  ORDER_TOKEN_HEADER,
  type OrderHistoryDto,
  orderHistorySchema,
  orderNumberSchema,
  type OrderPageDto,
  orderPageSchema,
  orderTokenSchema,
  type OrderTransitionRequest,
  orderTransitionRequestSchema,
  type PlacedOrderDto,
  placedOrderSchema,
  type PlaceOrderRequest,
  placeOrderRequestSchema,
  type StaffOrderDto,
  staffOrderSchema,
} from './orders.contract.js';
import { orderChannel, orderState } from './orders.schema.js';
import { type OrderView, OrdersService } from './orders.service.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** The order token header; `400` when missing or malformed. */
const OrderToken = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const value = ctx.switchToHttp().getRequest<Request>().headers[
      ORDER_TOKEN_HEADER
    ];
    const parsed = orderTokenSchema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException(
        `Missing or malformed ${ORDER_TOKEN_HEADER} header`,
      );
    }
    return parsed.data;
  },
);

/**
 * Orders. Placing and the guest view are public — the cart token, the
 * customer token or the order token is the credential. Staff reads need
 * `orders:read`, transitions `orders:fulfil`, cancelling `orders:cancel`; all
 * are limited to the user's locations.
 */
@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @RateLimit(['order-create'])
  @Public()
  @UseGuards(OptionalCustomerGuard)
  @ApiHeader({
    name: 'X-Cart-Token',
    required: false,
    description:
      'Guest cart: the token `POST /cart` returned; also the idempotency key',
  })
  @ApiHeader({
    name: 'X-Customer-Token',
    required: false,
    description:
      'The customer token: the order is linked to the account. Without `X-Cart-Token` the cart of the account is ordered and the body needs `cart`; an invalid or ended token is then `401`. With `X-Cart-Token` an invalid token places a guest order, never an error',
  })
  @ApiOperation({
    summary: 'Place the cart as an order',
    description:
      'Public. Re-checks the cart in one transaction, snapshots names, SKUs and prices, and deletes the cart. A courier delivery is priced by the delivery zone of the store that covers the given point (computed again here, never taken from the client); the cost is part of the totals and frozen with the order. Idempotent per cart: repeating the call with the same cart (guest token, or `cart.id` of the account) returns the same order. The order token is the guest link; keep it and send it as `X-Order-Token`.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: placedOrderSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(
      HttpStatus.UNAUTHORIZED,
      'No `X-Cart-Token`, and the customer session is not valid',
    ),
  )
  @ApiResponse(
    error(
      HttpStatus.NOT_FOUND,
      'Unknown or expired cart, and no order from it',
    ),
  )
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The cart is not ready (the message lists the issues), or it is not the one in `cart.revision` (`code: CART_CHANGED`), or courier delivery is not available for the address, or the delivery slot is missing, unknown, too soon or full, or `online` is chosen while online payment is off',
    ),
  )
  async place(
    @Owner() owner: CartOwner,
    @Body({ schema: placeOrderRequestSchema }) body: PlaceOrderRequest,
    @OptionalCustomer() customer: AuthenticatedCustomer | undefined,
  ): Promise<PlacedOrderDto> {
    const { token, view } = await this.orders.placeFromCart(
      { owner, seen: body.cart },
      body.contact,
      body.shipment.method === 'courier'
        ? {
            ...body.shipment,
            slotStart: body.shipment.slotStart
              ? new Date(body.shipment.slotStart)
              : undefined,
          }
        : body.shipment,
      body.paymentMethod,
      body.locale,
      customer?.id,
    );
    return { token, order: toGuestDto(view) };
  }

  // Before `:number`, so `guest` is not read as an order number.
  @Get('guest')
  @RateLimit(['read'])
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
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: guestOrderStatusSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async guest(@OrderToken() token: string): Promise<GuestOrderStatusDto> {
    const { view, steps } = await this.orders.byToken(token);
    return {
      ...toGuestDto(view),
      history: steps.map(({ state, at }) => ({ state, at: at.toISOString() })),
    };
  }

  // Before `:number`, so `mine` is not read as an order number.
  @Get('mine')
  @RateLimit(['read'])
  @CustomerAuth()
  @ApiOperation({
    summary: "The signed-in customer's orders, newest first",
    description:
      "Cursor page. The orders placed while signed in, and guest orders placed earlier with the customer's verified email, or without an email and with the verified phone. Each carries its token, which opens the status page.",
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: customerOrderPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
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
  async mine(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Query({ schema: customerOrdersQuerySchema }) query: CustomerOrdersQuery,
  ): Promise<CustomerOrderPageDto> {
    const page = await this.orders.listForCustomer(customer, query);
    return {
      items: page.items.map((o) => ({
        number: o.number,
        token: o.token,
        state: o.state,
        paymentState: o.paymentState,
        method: o.method,
        locationId: o.locationId,
        total: toMoney(o.total),
        placedAt: o.placedAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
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
  @ApiQuery({
    name: 'channel',
    required: false,
    enum: orderChannel.enumValues,
    description:
      'Only orders of this channel: `online` (the website) or `pos` (counter sales)',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description:
      "Search, 1–100 characters: a part of the order number, the buyer's name or email (case-insensitive) or, for a term of 3 or more digits without letters, of the buyer's phone (spaces and signs ignored)",
  })
  @ApiQuery({
    name: 'refundDue',
    required: false,
    enum: ['true', 'false'],
    description:
      '`true`: only orders that still owe the customer money (cancelled or expired and not refunded in full, or paid above their total)',
  })
  @ApiQuery({
    name: 'customerId',
    required: false,
    type: String,
    format: 'uuid',
    description:
      'Only orders of this customer account: placed while signed in, and guest orders with its verified email, or without an email and with its verified phone',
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
        shipmentState: o.shipmentState,
        locationId: o.locationId,
        contactName: o.contactName,
        total: toMoney(o.total),
        paymentTotal: toMoney(o.paymentTotal),
        refundTotal: toMoney(o.refundTotal),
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
    return toStaffDto(await this.orders.byNumber(user, number), user);
  }

  @Get(':number/history')
  @ApiBearerAuth()
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'State changes of an order, oldest first',
    description:
      'The order, its payments and its shipment: who moved each state machine and when. Not paginated: one order has a bounded number of transitions.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: orderHistorySchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
  ): Promise<OrderHistoryDto> {
    const { changes, names } = await this.orders.history(user, number);
    return {
      items: changes.map((c) => ({
        id: c.id,
        entityType: c.entityType,
        entityId: c.entityId,
        field: c.field,
        event: c.event,
        previousState: c.previousState,
        nextState: c.nextState,
        actor: c.userId
          ? { id: c.userId, name: names.get(c.userId) ?? '' }
          : null,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  @Post(':number/transitions')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @RequirePermission('orders:fulfil')
  @ApiOperation({
    summary: 'Move the order to its next fulfilment state',
    description:
      'Applies a state machine event and moves the shipment with it; `409` when the event is not allowed from the current state (also for the loser of two concurrent calls) or for the shipment method (`mark_ready` is pickup only, `dispatch` courier only), and `409` with code `payment_required` for `complete` of an order that is not paid (an in-store pickup is paid and handed over at the counter: `POST /pos/pickups/{number}/handover`). Returns the updated order.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: staffOrderSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'Event not allowed from the current state or for the shipment method, or `complete` of an unpaid order (`payment_required`)',
    ),
  )
  async transition(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
    @Body({ schema: orderTransitionRequestSchema })
    body: OrderTransitionRequest,
  ): Promise<StaffOrderDto> {
    const view = await this.orders.transition(user, number, body.event);
    return toStaffDto(view, user);
  }

  @Post(':number/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @RequirePermission('orders:cancel')
  @ApiOperation({
    summary: 'Cancel the order',
    description:
      'Allowed until the order is handed over or with the courier: from `placed`, `confirmed`, `assembling`, `ready_for_pickup`; otherwise `409`. Returns the updated order.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: staffOrderSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(HttpStatus.CONFLICT, 'The order can no longer be cancelled'),
  )
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
  ): Promise<StaffOrderDto> {
    const view = await this.orders.transition(user, number, 'cancel');
    return toStaffDto(view, user);
  }
}

/** Guest view + channel, contact and costs (only with `inventory:costs`). */
export function toStaffDto(
  view: OrderView,
  user: AuthenticatedUser,
): StaffOrderDto {
  const showCosts = user.permissions.includes('inventory:costs');
  const cost = (v: bigint | null) =>
    showCosts && v !== null ? toMoney(v) : null;
  return {
    ...toGuestDto(view),
    channel: view.order.channel,
    contact:
      view.order.contactName !== null && view.order.contactPhone !== null
        ? {
            name: view.order.contactName,
            phone: view.order.contactPhone,
            email: view.order.contactEmail,
          }
        : null,
    customerId: view.order.customerId,
    shipment: {
      ...shipmentDto(view),
      address: view.shipment.deliveryAddress,
      latitude: view.shipment.deliveryLatitude,
      longitude: view.shipment.deliveryLongitude,
      distanceM: view.selectedRate.distanceM,
      recipient:
        view.shipment.recipientName !== null &&
        view.shipment.recipientPhone !== null
          ? {
              name: view.shipment.recipientName,
              phone: view.shipment.recipientPhone,
            }
          : null,
      cardMessage: view.shipment.cardMessage,
      isAnonymous: view.shipment.isAnonymous,
    },
    items: view.items.map((i) => ({
      ...toItemDto(i),
      unitCost: cost(i.unitCost),
      cost: cost(i.cost),
    })),
    adjustments: view.adjustments.map((a) => ({
      ...toAdjustmentDto(a),
      reason: a.reason,
      note: a.note,
      approvedBy: a.approverName,
    })),
  };
}

function toAdjustmentDto(a: OrderView['adjustments'][number]) {
  return {
    orderItemId: a.orderItemId,
    shipmentId: a.shipmentId,
    sourceType: a.sourceType,
    label: a.label,
    amount: toMoney(a.amount),
  };
}

function toItemDto(i: OrderView['items'][number]) {
  return {
    id: i.id,
    kind: i.kind,
    variantId: i.variantId,
    productName: i.productName,
    sku: i.sku,
    qty: i.qty,
    unitPrice: toMoney(i.unitPrice),
    amount: toMoney(i.amount),
    adjustmentTotal: toMoney(i.adjustmentTotal),
    total: toMoney(i.total),
    components: i.components.map((c) => ({
      variantId: c.variantId,
      productName: c.productName,
      sku: c.sku,
      qty: c.qty,
      unitPrice: toMoney(c.unitPrice),
    })),
  };
}

function shipmentDto({ shipment, selectedRate }: OrderView) {
  return {
    method: shipment.method,
    state: shipment.state,
    cost: toMoney(selectedRate.cost),
    slotStart: shipment.slotStart?.toISOString() ?? null,
    slotEnd: shipment.slotEnd?.toISOString() ?? null,
  };
}

function toGuestDto(view: OrderView): GuestOrderDto {
  const { order, items, adjustments } = view;
  return {
    number: order.number,
    state: order.state,
    paymentState: order.paymentState,
    paymentMethod: order.paymentMethod,
    paymentExpiresAt: order.paymentExpiresAt?.toISOString() ?? null,
    shipmentState: order.shipmentState,
    locale: order.locale,
    shipment: shipmentDto(view),
    locationId: order.locationId,
    placedAt: order.placedAt.toISOString(),
    pickupExpiresAt: order.pickupExpiresAt?.toISOString() ?? null,
    items: items.map(toItemDto),
    adjustments: adjustments.map(toAdjustmentDto),
    itemTotal: toMoney(order.itemTotal),
    adjustmentTotal: toMoney(order.adjustmentTotal),
    promoTotal: toMoney(order.promoTotal),
    shipmentTotal: toMoney(order.shipmentTotal),
    total: toMoney(order.total),
    paymentTotal: toMoney(order.paymentTotal),
    refundTotal: toMoney(order.refundTotal),
  };
}
