import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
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
  type CreateSupplierRequest,
  createSupplierRequestSchema,
  type ListSuppliersQuery,
  listSuppliersQuerySchema,
  type SupplierDto,
  supplierIdSchema,
  type SupplierPageDto,
  supplierPageSchema,
  supplierSchema,
  type UpdateSupplierRequest,
  updateSupplierRequestSchema,
} from './procurement.contract.js';
import type { Supplier } from './procurement.schema.js';
import { SuppliersService } from './suppliers.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** The supplier directory. Owner and admin read and manage. */
@ApiTags('suppliers')
@ApiBearerAuth()
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermission('procurement:read')
  @ApiOperation({
    summary: 'Suppliers, newest first',
    description:
      'Cursor page; `q` searches names and tax ids. Archived suppliers are hidden unless `includeArchived=true`.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: supplierPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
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
    description: 'Search in supplier names and tax ids',
  })
  @ApiQuery({
    name: 'includeArchived',
    required: false,
    enum: ['true', 'false'],
    description: 'Also return archived suppliers (default false)',
  })
  async list(
    @Query({ schema: listSuppliersQuerySchema }) query: ListSuppliersQuery,
  ): Promise<SupplierPageDto> {
    const page = await this.suppliers.list({
      limit: query.limit,
      cursor: query.cursor,
      q: query.q,
      includeArchived: query.includeArchived === 'true',
    });
    return { ...page, items: page.items.map(toDto) };
  }

  @Get(':id')
  @RequirePermission('procurement:read')
  @ApiOperation({ summary: 'One supplier' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: supplierSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @Param('id', { schema: supplierIdSchema }) id: string,
  ): Promise<SupplierDto> {
    return toDto(await this.suppliers.get(id));
  }

  @Post()
  @RequirePermission('procurement:manage')
  @ApiOperation({ summary: 'Add a supplier' })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: supplierSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Name or tax id already taken'))
  async create(
    @Body({ schema: createSupplierRequestSchema }) body: CreateSupplierRequest,
  ): Promise<SupplierDto> {
    return toDto(await this.suppliers.create(body));
  }

  @Patch(':id')
  @RequirePermission('procurement:manage')
  @ApiOperation({
    summary: 'Change a supplier, archive or restore it',
    description:
      'Suppliers are never deleted: set `status: archived`. Set an optional field to `null` to clear it.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: supplierSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Name or tax id already taken'))
  async update(
    @Param('id', { schema: supplierIdSchema }) id: string,
    @Body({ schema: updateSupplierRequestSchema }) body: UpdateSupplierRequest,
  ): Promise<SupplierDto> {
    return toDto(await this.suppliers.update(id, body));
  }
}

function toDto(supplier: Supplier): SupplierDto {
  return {
    id: supplier.id,
    name: supplier.name,
    status: supplier.status,
    taxId: supplier.taxId,
    contactName: supplier.contactName,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    note: supplier.note,
    createdAt: supplier.createdAt.toISOString(),
    updatedAt: supplier.updatedAt.toISOString(),
  };
}
