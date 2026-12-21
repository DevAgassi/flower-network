import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  Delete,
  type ExecutionContext,
  Get,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  type CartDeliverySlotsDto,
  cartDeliverySlotsSchema,
  toShippingOptionDto,
} from '../fulfillment/fulfillment.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import type { CartView } from './cart-view.js';
import {
  CART_TOKEN_HEADER,
  type CartDto,
  type CartShippingOptionsDto,
  cartShippingOptionsSchema,
  cartSchema,
  cartTokenSchema,
  type CreateCartRequest,
  createCartRequestSchema,
  type CreatedCartDto,
  createdCartSchema,
  latitudeQuerySchema,
  longitudeQuerySchema,
  type SetCartCouponRequest,
  setCartCouponRequestSchema,
  couponNotApplicableSchema,
  type SetCartItemRequest,
  setCartItemRequestSchema,
  type SetCartLocationRequest,
  setCartLocationRequestSchema,
  variantIdParamSchema,
} from './cart.contract.js';
import { CartService, MAX_CART_LINES } from './cart.service.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** The cart token from the `X-Cart-Token` header; `400` when missing or malformed. */
const CartToken = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const value = ctx.switchToHttp().getRequest<Request>().headers[
      CART_TOKEN_HEADER
    ];
    const parsed = cartTokenSchema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException('Missing or malformed X-Cart-Token header');
    }
    return parsed.data;
  },
);

const tokenHeader = ApiHeader({
  name: 'X-Cart-Token',
  required: true,
  description: 'The token `POST /cart` returned',
});

/**
 * Public storefront cart (CRT-01). Whoever holds the token owns the cart; no
 * session is needed. Every write answers with the fresh cart.
 */
@ApiTags('cart')
@Controller('cart')
@Public()
export class CartController {
  constructor(private readonly carts: CartService) {}

  @Post()
  @RateLimit(['cart-create'])
  @ApiOperation({
    summary: 'Create an empty cart',
    description:
      'Public. The token is returned only in this response; keep it on the server side (cookie) and send it as `X-Cart-Token`.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: createdCartSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  async create(
    @Body({ schema: createCartRequestSchema }) body: CreateCartRequest,
  ): Promise<CreatedCartDto> {
    const { token, cart } = await this.carts.create(body.locationId);
    return { token, cart: toDto(cart) };
  }

  @Get()
  @RateLimit(['read'])
  @tokenHeader
  @ApiOperation({
    summary: 'The cart with live prices, availability and issues',
    description: 'Public. Reading does not extend the expiry.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  async get(@CartToken() token: string): Promise<CartDto> {
    return toDto(await this.carts.view(token));
  }

  @Get('shipping-rates')
  @RateLimit(['read'])
  @tokenHeader
  @ApiOperation({
    summary: 'Delivery options of the cart for an address',
    description:
      "Public preview for the checkout: pickup is free; courier is priced by the store's delivery zone of the point, or not available with a reason. Uses the cart's current goods total; placing the order computes the options again. Give both coordinates or none (then courier says `address_required` when the store delivers).",
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: cartShippingOptionsSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The cart has no active store'))
  @ApiQuery({
    name: 'latitude',
    required: false,
    type: Number,
    description: 'Delivery point, WGS 84 degrees; together with longitude',
  })
  @ApiQuery({
    name: 'longitude',
    required: false,
    type: Number,
    description: 'Delivery point, WGS 84 degrees; together with latitude',
  })
  async shippingRates(
    @CartToken() token: string,
    @Query('latitude', { schema: latitudeQuerySchema })
    latitude: number | undefined,
    @Query('longitude', { schema: longitudeQuerySchema })
    longitude: number | undefined,
  ): Promise<CartShippingOptionsDto> {
    if ((latitude === undefined) !== (longitude === undefined)) {
      throw new BadRequestException(
        'Give both latitude and longitude, or neither',
      );
    }
    const options = await this.carts.shippingOptions(
      token,
      latitude === undefined ? undefined : { latitude, longitude: longitude! },
    );
    return { options: options.map(toShippingOptionDto) };
  }

  @Get('delivery-slots')
  @RateLimit(['read'])
  @tokenHeader
  @ApiOperation({
    summary: 'Delivery slots of the cart store',
    description:
      "Public list for the checkout: the next 14 days of the cart's store, slots less than 60 minutes ahead left out, full or closed ones marked `available: false`. Empty when the store has no delivery schedule (courier orders then need no slot). Send the chosen `startsAt` as `slotStart` in `POST /orders`.",
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: cartDeliverySlotsSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The cart has no active store'))
  async deliverySlots(
    @CartToken() token: string,
  ): Promise<CartDeliverySlotsDto> {
    const slots = await this.carts.deliverySlotsOf(token);
    return {
      slots: slots.map((s) => ({
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        available: s.available,
      })),
    };
  }

  @Put('location')
  @RateLimit(['write'])
  @tokenHeader
  @ApiOperation({ summary: 'Choose the store to buy from' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(
      HttpStatus.NOT_FOUND,
      'Unknown or expired cart, or not an active store',
    ),
  )
  async setLocation(
    @CartToken() token: string,
    @Body({ schema: setCartLocationRequestSchema })
    body: SetCartLocationRequest,
  ): Promise<CartDto> {
    return toDto(await this.carts.setLocation(token, body.locationId));
  }

  @Put('coupon')
  @RateLimit(['coupon'])
  @tokenHeader
  @ApiOperation({
    summary: 'Apply a coupon code',
    description:
      'Public. The code (case does not matter) must apply to the cart now; otherwise `409` with `code: COUPON_NOT_APPLICABLE` and the `reason`, and nothing is saved. One code per cart: a new one replaces the old.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'The code is unknown or does not apply (`reason`)',
    standardSchema: couponNotApplicableSchema,
  })
  async setCoupon(
    @CartToken() token: string,
    @Body({ schema: setCartCouponRequestSchema }) body: SetCartCouponRequest,
  ): Promise<CartDto> {
    return toDto(await this.carts.setCoupon(token, body.code));
  }

  @Delete('coupon')
  @RateLimit(['write'])
  @tokenHeader
  @ApiOperation({
    summary: 'Remove the coupon code',
    description: 'Also succeeds when the cart has no code.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  async removeCoupon(@CartToken() token: string): Promise<CartDto> {
    return toDto(await this.carts.removeCoupon(token));
  }

  @Put('items/:variantId')
  @RateLimit(['write'])
  @tokenHeader
  @ApiOperation({
    summary: 'Set the quantity of a line (adds it when missing)',
    description: `Idempotent: the quantity replaces the current one. Only a variant the storefront shows and that has a price; stock is reported in the cart, not checked here. At most ${MAX_CART_LINES} lines.`,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Invalid input or not for sale'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The cart is full'))
  async setItem(
    @CartToken() token: string,
    @Param('variantId', { schema: variantIdParamSchema }) variantId: string,
    @Body({ schema: setCartItemRequestSchema }) body: SetCartItemRequest,
  ): Promise<CartDto> {
    return toDto(
      await this.carts.setItem(token, variantId.toLowerCase(), body.qty),
    );
  }

  @Delete('items/:variantId')
  @RateLimit(['write'])
  @tokenHeader
  @ApiOperation({
    summary: 'Remove a line',
    description: 'Also succeeds when the line is not in the cart.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  async removeItem(
    @CartToken() token: string,
    @Param('variantId', { schema: variantIdParamSchema }) variantId: string,
  ): Promise<CartDto> {
    return toDto(await this.carts.removeItem(token, variantId.toLowerCase()));
  }
}

const money = (v: bigint | null) => (v === null ? null : v.toString());

function toDto(cart: CartView): CartDto {
  return {
    locationId: cart.locationId,
    expiresAt: cart.expiresAt.toISOString(),
    items: cart.items.map((i) => ({
      variantId: i.variantId,
      productId: i.productId,
      productName: i.productName,
      sku: i.sku,
      qty: i.qty,
      unitPrice: money(i.unitPrice),
      amount: money(i.amount),
      total: money(i.total),
      availableQty: i.availableQty,
      issues: i.issues,
    })),
    itemTotal: cart.itemTotal.toString(),
    adjustmentTotal: cart.adjustmentTotal.toString(),
    promoTotal: cart.promoTotal.toString(),
    adjustments: cart.adjustments.map((a) => ({
      label: a.label,
      amount: a.amount.toString(),
      target: a.target,
      variantId: a.variantId,
    })),
    coupon: cart.coupon,
    shipmentTotal: cart.shipmentTotal.toString(),
    total: cart.total.toString(),
    issues: cart.issues,
    checkoutReady: cart.checkoutReady,
  };
}
