import {
  applyDecorators,
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { CUSTOMER_TOKEN_HEADER } from '../customers/customers.contract.js';
import { OptionalCustomerGuard } from '../customers/customer.guard.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { CART_TOKEN_HEADER, cartTokenSchema } from './cart.contract.js';

/**
 * Whose cart a request is about (IAM-07): the guest cart of a token, or the
 * one cart of a signed-in customer.
 */
export type CartOwner = { token: string } | { customerId: string };

/**
 * The owner from the headers. `X-Cart-Token` names a guest cart and decides
 * alone; without it the cart is the signed-in customer's. An ended session is
 * `401`, never a guest: the caller would otherwise go on with another cart
 * unnoticed. Needs `OptionalCustomerGuard` on the route.
 */
export function cartOwnerOf(
  request: Pick<Request, 'headers' | 'customer'>,
): CartOwner {
  const value = request.headers[CART_TOKEN_HEADER];
  if (value !== undefined) {
    const parsed = cartTokenSchema.safeParse(value);
    if (parsed.success) return { token: parsed.data };
    throw new BadRequestException('Malformed X-Cart-Token header');
  }
  if (request.customer) return { customerId: request.customer.id };
  if (request.headers[CUSTOMER_TOKEN_HEADER] !== undefined) {
    throw new UnauthorizedException('Sign in required');
  }
  throw new BadRequestException(
    'Send X-Cart-Token, or X-Customer-Token of a signed-in customer',
  );
}

/** `cartOwnerOf` the current request. */
export const Owner = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CartOwner =>
    cartOwnerOf(ctx.switchToHttp().getRequest<Request>()),
);

/** A route about one cart: resolves the customer and documents both headers. */
export const CartAccess = () =>
  applyDecorators(
    UseGuards(OptionalCustomerGuard),
    ApiHeader({
      name: 'X-Cart-Token',
      required: false,
      description:
        'Guest cart: the token `POST /cart` returned. When sent, it decides which cart is used',
    }),
    ApiHeader({
      name: 'X-Customer-Token',
      required: false,
      description:
        'Cart of the signed-in customer; used without `X-Cart-Token`. One of the two is required',
    }),
    ApiResponse({
      status: HttpStatus.UNAUTHORIZED,
      description: 'No `X-Cart-Token`, and the customer session is not valid',
      standardSchema: apiErrorSchema,
    }),
  );
