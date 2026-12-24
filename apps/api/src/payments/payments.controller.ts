import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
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
  type StartPaymentDto,
  startPaymentSchema,
  type WebhookAckDto,
  webhookAckSchema,
  webhookProviderSchema,
  type StaffPaymentListDto,
  staffPaymentListSchema,
} from './payments.contract.js';
import type { PaymentRow } from './payments.schema.js';
import { PaymentsService } from './payments.service.js';
import { NoRateLimit, RateLimit } from '../rate-limit/rate-limit.decorators.js';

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
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Payment methods available at checkout',
    description:
      'Public. `online` is listed only when an enabled provider accepts the network currency; `providers` names them, the default first. `in_store` is only for pickup orders; a courier order must be paid online.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: paymentMethodsSchema })
  methods(): Promise<PaymentMethodsDto> {
    return this.payments.methods();
  }

  @Post('orders/guest/payments')
  @RateLimit(['payment-start'])
  @Public()
  @ApiHeader({
    name: 'X-Order-Token',
    required: true,
    description: 'The token `POST /orders` returned',
  })
  @ApiOperation({
    summary: 'Pay the order online',
    description:
      'Public. Opens an online payment for the amount still owed at `provider` (default the first enabled). With the fake provider the payment completes at once and the order is confirmed; with a redirect provider the answer carries `redirectUrl` and the provider webhook settles it. The body is optional. Idempotent while an attempt is open: a repeated call returns the same pending payment (an attempt that never got a redirect URL is first checked at its provider). A failed attempt may be retried until the payment deadline.',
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
  // The body may be left out: the generated contract says so, too.
  @ApiBody({ required: false })
  async start(
    @OrderToken() token: string,
    @Body({ schema: startPaymentSchema.optional() })
    body: StartPaymentDto | undefined,
  ): Promise<GuestPaymentDto> {
    return toGuestPayment(await this.payments.start(token, body));
  }

  @Post('payments/webhooks/:provider')
  @NoRateLimit(
    'Provider callbacks are signed and must never be lost: a missed one loses a payment state',
  )
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Payment provider webhook',
    description:
      'Public, called by the payment provider (LiqPay posts `application/x-www-form-urlencoded` with `data` and `signature`; monobank posts JSON signed in the `x-sign` header; WayForPay posts JSON labelled as a form, with `merchantSignature`). The provider verifies the request itself. `200` when processed or already processed, with the answer the provider expects (WayForPay: a signed `accept`); `400` bad signature or payload (nothing stored); `404` unknown or disabled provider; a server error when it could not be checked or stored, so the provider repeats it. Not for the storefront.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: webhookAckSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Bad signature or payload'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Unknown or disabled provider'))
  async webhook(
    @Param('provider', { schema: webhookProviderSchema }) provider: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
    @Req() { rawBody }: RawBodyRequest<Request>,
  ): Promise<WebhookAckDto> {
    const request = { headers, body, rawBody };
    const reply = await this.payments.handleWebhook(provider, request);
    return reply ?? { received: true };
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
      items: rows.map(toStaffPayment),
    };
  }
}

/** The staff view of a payment (also the payment of a POS sale). */
export function toStaffPayment(p: PaymentRow) {
  return {
    ...toGuestPayment(p),
    provider: p.provider,
    providerRef: p.providerRef,
    cashRounding: toMoney(p.cashRounding),
  };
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
