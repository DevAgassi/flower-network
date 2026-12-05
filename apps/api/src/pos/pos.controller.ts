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
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { toStaffDto } from '../orders/orders.controller.js';
import { toStaffPayment } from '../payments/payments.controller.js';
import {
  IDEMPOTENCY_KEY_HEADER,
  idempotencyKeySchema,
  posLocationIdSchema,
  type PosProductPageDto,
  type PosProductsQuery,
  posProductPageSchema,
  posProductsQuerySchema,
  type PosSaleDto,
  type PosSaleRequest,
  posSaleRequestSchema,
  posSaleSchema,
} from './pos.contract.js';
import { PosSales } from './pos-sales.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** The `Idempotency-Key` header as a UUID; `400` when missing or malformed. */
const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const value = ctx.switchToHttp().getRequest<Request>().headers[
      IDEMPOTENCY_KEY_HEADER
    ];
    const parsed = idempotencyKeySchema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException(
        'Missing or malformed Idempotency-Key header (a UUID)',
      );
    }
    return parsed.data;
  },
);

/** The staff POS: quick counter sales and the product search (POS-01). */
@ApiTags('pos')
@Controller('pos')
export class PosController {
  constructor(private readonly sales: PosSales) {}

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
      'One transaction: an order of channel `pos` with its lines, stock consumed (FIFO cost), a pickup shipment at the store, the counter payment for the whole total, the order `completed` and `paid`. Sells what the storefront sells (storefront-visible variants with a price). `expectedTotal` is what the customer was shown; a different computed total is `409` with code `pos_total_changed` and the new `total`, nothing written. The store must be an active store the user may access.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: posSaleSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Not an active store'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`insufficient_stock` (the ledger body), items not for sale (the message names the variants), `pos_total_changed` (with `total`), or the key was used at another store',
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
}
