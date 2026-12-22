import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  Delete,
  type ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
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
import type { AuthenticatedCustomer } from '../customers/authenticated-customer.js';
import {
  CurrentCustomer,
  CustomerAuth,
  OptionalCustomerGuard,
} from '../customers/customer.guard.js';
import { CUSTOMER_TOKEN_HEADER } from '../customers/customers.contract.js';
import { CartAccess, type CartOwner, Owner } from './cart-owner.js';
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

/** The guest cart token of a merge; `400` when missing or malformed. */
const GuestCartToken = createParamDecorator(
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

/**
 * Public storefront cart (CRT-01). Whoever holds the token owns a guest cart;
 * a signed-in customer has one cart on every device (IAM-07), see
 * `cartOwnerOf`. Every write answers with the fresh cart.
 */
@ApiTags('cart')
@Controller('cart')
@Public()
export class CartController {
  constructor(private readonly carts: CartService) {}

  @Post()
  @RateLimit(['cart-create'])
  @ApiOperation({
    summary: 'Create an empty cart, or open the cart of the customer',
    description:
      'Public. Without `X-Customer-Token`: a new guest cart. Its token is returned only in this response; keep it on the server side (cookie) and send it as `X-Cart-Token`. With `X-Customer-Token`: the one cart of the account, created when there is none (`token` is null); a `locationId` replaces its store.',
  })
  @UseGuards(OptionalCustomerGuard)
  @ApiHeader({
    name: 'X-Customer-Token',
    required: false,
    description:
      'The customer token: opens the cart of the account. An invalid or ended one is `401`, never a guest cart',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: createdCartSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(HttpStatus.UNAUTHORIZED, 'The customer session is not valid'),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  async create(
    @Req() request: Request,
    @Body({ schema: createCartRequestSchema }) body: CreateCartRequest,
  ): Promise<CreatedCartDto> {
    if (request.headers[CUSTOMER_TOKEN_HEADER] !== undefined) {
      if (!request.customer) {
        throw new UnauthorizedException('Sign in required');
      }
      const cart = await this.carts.open(request.customer.id, body.locationId);
      return { token: null, cart: toDto(cart) };
    }
    const { token, cart } = await this.carts.create(body.locationId);
    return { token, cart: toDto(cart) };
  }

  @Post('merge')
  @HttpCode(HttpStatus.OK)
  @RateLimit(['write'])
  @CustomerAuth()
  @ApiHeader({
    name: 'X-Cart-Token',
    required: true,
    description: 'The guest cart to move into the cart of the customer',
  })
  @ApiOperation({
    summary: "Move a guest cart into the customer's cart after sign-in",
    description:
      'The lines move to the cart of the account and the guest cart is deleted. A variant in both keeps the larger quantity; the store and the coupon of the guest cart win when set. Safe to repeat: an unknown, expired or already merged guest cart changes nothing. Answers with the cart of the account; drop the guest token then.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async merge(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @GuestCartToken() token: string,
  ): Promise<CartDto> {
    return toDto(await this.carts.merge(customer.id, token));
  }

  @Get()
  @RateLimit(['read'])
  @CartAccess()
  @ApiOperation({
    summary: 'The cart with live prices, availability and issues',
    description: 'Public. Reading does not extend the expiry.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  async get(@Owner() owner: CartOwner): Promise<CartDto> {
    return toDto(await this.carts.view(owner));
  }

  @Get('shipping-rates')
  @RateLimit(['read'])
  @CartAccess()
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
    @Owner() owner: CartOwner,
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
      owner,
      latitude === undefined ? undefined : { latitude, longitude: longitude! },
    );
    return { options: options.map(toShippingOptionDto) };
  }

  @Get('delivery-slots')
  @RateLimit(['read'])
  @CartAccess()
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
    @Owner() owner: CartOwner,
  ): Promise<CartDeliverySlotsDto> {
    const slots = await this.carts.deliverySlotsOf(owner);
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
  @CartAccess()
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
    @Owner() owner: CartOwner,
    @Body({ schema: setCartLocationRequestSchema })
    body: SetCartLocationRequest,
  ): Promise<CartDto> {
    return toDto(await this.carts.setLocation(owner, body.locationId));
  }

  @Put('coupon')
  @RateLimit(['coupon'])
  @CartAccess()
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
    @Owner() owner: CartOwner,
    @Body({ schema: setCartCouponRequestSchema }) body: SetCartCouponRequest,
  ): Promise<CartDto> {
    return toDto(await this.carts.setCoupon(owner, body.code));
  }

  @Delete('coupon')
  @RateLimit(['write'])
  @CartAccess()
  @ApiOperation({
    summary: 'Remove the coupon code',
    description: 'Also succeeds when the cart has no code.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  async removeCoupon(@Owner() owner: CartOwner): Promise<CartDto> {
    return toDto(await this.carts.removeCoupon(owner));
  }

  @Put('items/:variantId')
  @RateLimit(['write'])
  @CartAccess()
  @ApiOperation({
    summary: 'Set the quantity of a line (adds it when missing)',
    description: `Idempotent: the quantity replaces the current one. Only a variant the storefront shows and that has a price; stock is reported in the cart, not checked here. At most ${MAX_CART_LINES} lines.`,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Invalid input or not for sale'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The cart is full'))
  async setItem(
    @Owner() owner: CartOwner,
    @Param('variantId', { schema: variantIdParamSchema }) variantId: string,
    @Body({ schema: setCartItemRequestSchema }) body: SetCartItemRequest,
  ): Promise<CartDto> {
    return toDto(
      await this.carts.setItem(owner, variantId.toLowerCase(), body.qty),
    );
  }

  @Delete('items/:variantId')
  @RateLimit(['write'])
  @CartAccess()
  @ApiOperation({
    summary: 'Remove a line',
    description: 'Also succeeds when the line is not in the cart.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: cartSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or expired cart'))
  async removeItem(
    @Owner() owner: CartOwner,
    @Param('variantId', { schema: variantIdParamSchema }) variantId: string,
  ): Promise<CartDto> {
    return toDto(await this.carts.removeItem(owner, variantId.toLowerCase()));
  }
}

const money = (v: bigint | null) => (v === null ? null : v.toString());

function toDto(cart: CartView): CartDto {
  return {
    id: cart.id,
    revision: cart.revision,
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
