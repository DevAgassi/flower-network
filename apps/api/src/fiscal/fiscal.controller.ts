import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  type FiscalDocumentView,
  FiscalDocumentsReader,
} from './fiscal-documents-reader.service.js';
import {
  type FiscalDocumentDetailDto,
  type FiscalDocumentDto,
  type FiscalDocumentPageDto,
  fiscalDocumentDetailSchema,
  fiscalDocumentPageSchema,
  type ListFiscalDocumentsQuery,
  listFiscalDocumentsQuerySchema,
} from './fiscal.contract.js';
import { storedReceiptLineSchema } from './receipt-lines.js';
import { z } from 'zod';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const documentIdSchema = z.uuid();

function toDto({ document: d, user }: FiscalDocumentView): FiscalDocumentDto {
  return {
    id: d.id,
    seq: d.seq.toString(),
    register: d.register,
    locationId: d.locationId,
    cashShiftId: d.cashShiftId,
    onlineShiftId: d.onlineShiftId,
    kind: d.kind,
    state: d.state,
    provider: d.provider,
    method: d.method,
    amount: d.amount === null ? null : toMoney(d.amount),
    orderId: d.orderId,
    orderNumber: d.payload.orderNumber ?? null,
    paymentId: d.paymentId,
    refundId: d.refundId,
    relatedDocumentId: d.relatedDocumentId,
    user,
    attempts: d.attempts,
    lastError: d.lastError,
    nextAttemptAt: d.nextAttemptAt.toISOString(),
    fiscalNumber: d.fiscalNumber,
    providerRef: d.providerRef,
    receiptUrl: d.receiptUrl,
    registeredAt: d.registeredAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  };
}

function toDetailDto(view: FiscalDocumentView): FiscalDocumentDetailDto {
  return {
    ...toDto(view),
    paymentProvider: view.document.payload.paymentProvider ?? null,
    paymentRef: view.document.payload.paymentRef ?? null,
    openingCash: view.document.payload.openingCash ?? null,
    lines: storedReceiptLineSchema
      .array()
      .parse(view.document.payload.lines ?? []),
  };
}

/** Staff read of the counter's fiscal documents (FSC-01). */
@ApiTags('fiscal')
@ApiBearerAuth()
@Controller('fiscal')
export class FiscalController {
  constructor(private readonly documents: FiscalDocumentsReader) {}

  @Get('documents')
  @RequirePermission('fiscal:read')
  @ApiOperation({
    summary: 'Fiscal documents, newest first',
    description:
      'Cursor page; limited to the stores the user works with (owner and admin: all). Online shift documents have no store: only users with access to all stores see them. The other filters narrow it.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: fiscalDocumentPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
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
    description: 'Only documents of this store',
  })
  @ApiQuery({
    name: 'cashShiftId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only documents of this cash shift',
  })
  @ApiQuery({
    name: 'onlineShiftId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only documents of this online shift',
  })
  @ApiQuery({
    name: 'register',
    required: false,
    enum: ['counter', 'online'],
    description:
      'Only documents of this register: a store counter or the online one',
  })
  @ApiQuery({
    name: 'orderId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only receipts of this order',
  })
  @ApiQuery({
    name: 'state',
    required: false,
    enum: ['pending', 'registered', 'failed'],
    description: 'Only documents in this state',
  })
  @ApiQuery({
    name: 'kind',
    required: false,
    enum: [
      'shift_open',
      'sale',
      'return',
      'cash_in',
      'cash_out',
      'shift_close',
    ],
    description: 'Only documents of this kind',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listFiscalDocumentsQuerySchema })
    query: ListFiscalDocumentsQuery,
  ): Promise<FiscalDocumentPageDto> {
    const page = await this.documents.list(user, query);
    return { items: page.items.map(toDto), nextCursor: page.nextCursor };
  }

  @Get('documents/:id')
  @RequirePermission('fiscal:read')
  @ApiOperation({
    summary: 'One fiscal document with its lines',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: fiscalDocumentDetailSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      'No access to the store, or an online shift document without access to all stores',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such document'))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: documentIdSchema }) id: string,
  ): Promise<FiscalDocumentDetailDto> {
    return toDetailDto(await this.documents.get(user, id));
  }
}
