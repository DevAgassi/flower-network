import {
  Controller,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  type CustomerRecordDto,
  type CustomerRecordPageDto,
  customerIdSchema,
  customerRecordPageSchema,
  customerRecordSchema,
  type ListCustomersQuery,
  listCustomersQuerySchema,
} from './customers.contract.js';
import type { CustomerRow } from './customers.schema.js';
import { CustomersService } from './customers.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

export function toCustomerRecord(row: CustomerRow): CustomerRecordDto {
  return {
    id: row.id,
    email: row.email,
    verifiedPhone: row.verifiedPhone,
    name: row.name,
    phone: row.phone,
    locale: row.locale,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  };
}

/**
 * Staff read of customer accounts (IAM-08). Registered after
 * `CustomersController` so `/customers/me` is matched before `/customers/:id`.
 */
@ApiTags('customers')
@Controller('customers')
export class CustomersStaffController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @ApiBearerAuth()
  @RequirePermission('customers:read')
  @ApiOperation({
    summary: 'Customer accounts, newest first',
    description:
      'Cursor page; `q` searches the email, the name or, from 3 digits without letters, the phone.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: customerRecordPageSchema,
  })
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
    name: 'q',
    required: false,
    type: String,
    description:
      'Part of the email or the name, or 3 or more digits of the phone, without letters',
  })
  async list(
    @Query({ schema: listCustomersQuerySchema }) query: ListCustomersQuery,
  ): Promise<CustomerRecordPageDto> {
    const page = await this.customers.list(query);
    return { ...page, items: page.items.map(toCustomerRecord) };
  }

  @Get(':id')
  @ApiBearerAuth()
  @RequirePermission('customers:read')
  @ApiOperation({ summary: 'One customer account' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: customerRecordSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Customer not found'))
  async get(
    @Param('id', { schema: customerIdSchema }) id: string,
  ): Promise<CustomerRecordDto> {
    const row = await this.customers.find(id);
    if (!row) throw new NotFoundException('Customer not found');
    return toCustomerRecord(row);
  }
}
