import {
  BadRequestException,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentUser,
  Public,
  RequirePermission,
} from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import {
  ORDER_TOKEN_HEADER,
  orderNumberSchema,
  orderTokenSchema,
} from '../orders/orders.contract.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  type GuestPaymentDto,
  guestPaymentSchema,
  type PaymentMethodsDto,
  paymentMethodsSchema,
  type StaffPaymentListDto,
  staffPaymentListSchema,
} from './payments.contract.js';
import type { PaymentRow } from './payments.schema.js';
import { PaymentsService } from './payments.service.js';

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
 * Payments of orders. Choosing the methods and starting an online payment
 * are public (the order token is the credential); staff read an order's
 * payments with `orders:read` inside their locations.
 */
@ApiTags('payments')
@Controller()
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
  ) {}

  @Get('payments/methods')
  @Public()
  @ApiOperation({
    summary: 'Payment methods available at checkout',
    description:
      'Public. `online` is listed only when a payment provider is configured. `in_store` is only for pickup orders; a courier order must be paid online.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: paymentMethodsSchema })
  methods(): PaymentMethodsDto {
    return {
      methods: this.payments.onlineAvailable
        ? ['online', 'in_store']
        : ['in_store'],
    };
  }

  @Post('orders/guest/payments')
  @Public()
  @ApiHeader({
    name: 'X-Order-Token',
    required: true,
    description: 'The token `POST /orders` returned',
  })
  @ApiOperation({
    summary: 'Pay the order online',
    description:
      'Public. Opens an online payment for the amount still owed. With the fake provider the payment completes at once and the order is confirmed; with a redirect provider the answer carries `redirectUrl`. Idempotent while an attempt is open: a repeated call returns the same pending payment. A failed attempt may be retried until the payment deadline.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: guestPaymentSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'Online payment is off, the order is paid in the store, already paid, not `placed` any more or past its payment deadline',
    ),
  )
  @ApiResponse(
    error(HttpStatus.BAD_GATEWAY, 'The payment provider failed; try again'),
  )
  async start(@OrderToken() token: string): Promise<GuestPaymentDto> {
    return toGuestPayment(await this.payments.start(token));
  }

  @Get('orders/:number/payments')
  @ApiBearerAuth()
  @RequirePermission('orders:read')
  @ApiOperation({
    summary: 'Payments of an order',
    description: 'Oldest first; limited to the locations the user works with.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: staffPaymentListSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
  ): Promise<StaffPaymentListDto> {
    const orderId = await this.orders.orderIdForStaff(user, number);
    const rows = await this.payments.listForOrder(orderId);
    return {
      items: rows.map((p) => ({
        ...toGuestPayment(p),
        provider: p.provider,
        providerRef: p.providerRef,
      })),
    };
  }
}

function toGuestPayment(p: PaymentRow): GuestPaymentDto {
  return {
    id: p.id,
    method: p.method,
    amount: toMoney(p.amount),
    state: p.state,
    redirectUrl: p.redirectUrl,
    createdAt: p.createdAt.toISOString(),
    settledAt: p.settledAt?.toISOString() ?? null,
  };
}
