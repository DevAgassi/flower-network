import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import type { AuthenticatedCustomer } from './authenticated-customer.js';
import { CustomerSessionStore } from './customer-session.store.js';
import {
  CUSTOMER_TOKEN_HEADER,
  customerTokenSchema,
} from './customers.contract.js';
import { CustomersService } from './customers.service.js';

/**
 * Resolves `X-Customer-Token` to a customer and sets `request.customer`
 * (and `request.customerToken`); null for a missing, malformed, ended or
 * orphaned token (the customer was deleted).
 */
@Injectable()
export class CustomerAuthentication {
  constructor(
    private readonly sessions: CustomerSessionStore,
    private readonly customers: CustomersService,
  ) {}

  async authenticate(request: Request): Promise<AuthenticatedCustomer | null> {
    const parsed = customerTokenSchema.safeParse(
      request.headers[CUSTOMER_TOKEN_HEADER],
    );
    if (!parsed.success) return null;
    const session = await this.sessions.resolve(parsed.data);
    const customer = session
      ? await this.customers.find(session.customerId)
      : undefined;
    if (!customer) return null;
    request.customer = {
      id: customer.id,
      email: customer.email,
      verifiedPhone: customer.verifiedPhone,
    };
    request.customerToken = parsed.data;
    return request.customer;
  }
}

/**
 * Route guard of the customer routes: `401` without a valid customer token.
 * The routes are `@Public()` for the global staff guard, which reads only
 * `Authorization`; a staff token here is no customer token and the other way
 * round.
 */
@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly auth: CustomerAuthentication) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!(await this.auth.authenticate(request))) {
      throw new UnauthorizedException('Sign in required');
    }
    return true;
  }
}

/**
 * Sets `request.customer` when the token is valid and lets every request
 * through: a stale token must never fail e.g. checkout.
 */
@Injectable()
export class OptionalCustomerGuard implements CanActivate {
  constructor(private readonly auth: CustomerAuthentication) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.auth.authenticate(context.switchToHttp().getRequest<Request>());
    return true;
  }
}

/** A customer route: public for the staff guard, `X-Customer-Token` required. */
export const CustomerAuth = () =>
  applyDecorators(
    Public(),
    UseGuards(CustomerGuard),
    ApiHeader({
      name: 'X-Customer-Token',
      required: true,
      description: 'The `token` of `POST /customer-auth/verify`',
    }),
    ApiResponse({
      status: HttpStatus.UNAUTHORIZED,
      description: 'No customer token, or it is invalid or ended',
      standardSchema: apiErrorSchema,
    }),
  );

/** The signed-in customer: `me(@CurrentCustomer() customer: AuthenticatedCustomer)`. */
export const CurrentCustomer = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedCustomer => {
    const customer = ctx.switchToHttp().getRequest<Request>().customer;
    // Only reachable without `CustomerGuard` by mistake: fail loudly.
    if (!customer) throw new UnauthorizedException();
    return customer;
  },
);

/** The customer behind an `OptionalCustomerGuard`, or undefined (a guest). */
export const OptionalCustomer = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedCustomer | undefined =>
    ctx.switchToHttp().getRequest<Request>().customer,
);
