import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { toMoney } from '../openapi/money.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import {
  type AssemblyDto,
  assemblyIdSchema,
  type AssemblyPageDto,
  assemblyPageSchema,
  assemblySchema,
  assemblyStatusSchema,
  type CreateAssemblyRequest,
  createAssemblyRequestSchema,
  type ListAssembliesQuery,
  listAssembliesQuerySchema,
  type UpdateAssemblyRequest,
  updateAssemblyRequestSchema,
} from './assemblies.contract.js';
import {
  AssembliesService,
  type AssemblySummaryView,
  type AssemblyView,
} from './assemblies.service.js';
import { assemblyNumber } from './assembly-lines.js';
import type { Assembly } from './inventory.schema.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/**
 * Bouquet assembly: a draft is edited, then posted to turn components into
 * stocked kits. Florists assemble at their own locations; costs are shown
 * only to holders of `inventory:costs`.
 */
@ApiTags('assemblies')
@ApiBearerAuth()
@Controller('assemblies')
export class AssembliesController {
  constructor(private readonly assemblies: AssembliesService) {}

  @Get()
  @RequirePermission('inventory:read')
  @ApiOperation({
    summary: 'Assemblies, newest first',
    description:
      'Cursor page without lines (`itemCount`, `totalCost`); limited to the locations the user works with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: assemblyPageSchema })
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
    name: 'status',
    required: false,
    enum: assemblyStatusSchema.options,
    description: 'Only assemblies in this status',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only assemblies of this location',
  })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: listAssembliesQuerySchema }) query: ListAssembliesQuery,
  ): Promise<AssemblyPageDto> {
    const page = await this.assemblies.list(user, query);
    const showCosts = canSeeCosts(user);
    return {
      items: page.items.map((v) => toSummaryDto(v, showCosts)),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':id')
  @RequirePermission('inventory:read')
  @ApiOperation({
    summary: 'One assembly with its lines and components',
    description:
      'A posted assembly shows what was consumed; a draft shows a preview of what the current recipes would consume.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: assemblySchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: assemblyIdSchema }) id: string,
  ): Promise<AssemblyDto> {
    return toDto(await this.assemblies.get(user, id), canSeeCosts(user));
  }

  @Post()
  @RequirePermission('inventory:assemble')
  @ApiOperation({
    summary: 'Draft an assembly',
    description: 'Moves no stock; post the draft to assemble the bouquets.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: assemblySchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Invalid body, archived location, a kit that is unknown, deleted, not sellable or not stocked',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createAssemblyRequestSchema }) body: CreateAssemblyRequest,
  ): Promise<AssemblyDto> {
    return toDto(await this.assemblies.create(user, body), canSeeCosts(user));
  }

  @Patch(':id')
  @RequirePermission('inventory:assemble')
  @ApiOperation({
    summary: 'Change a draft',
    description:
      '`items` replaces the whole list of lines. Set `note` to `null` to clear it.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: assemblySchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The assembly is not a draft'))
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: assemblyIdSchema }) id: string,
    @Body({ schema: updateAssemblyRequestSchema }) body: UpdateAssemblyRequest,
  ): Promise<AssemblyDto> {
    return toDto(
      await this.assemblies.update(user, id, body),
      canSeeCosts(user),
    );
  }

  @Post(':id/post')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:assemble')
  @ApiOperation({
    summary: 'Post a draft: consume the components, produce the bouquets',
    description:
      'Reads the recipes now and writes one `assembly_consume` movement per component (FIFO) and one `assembly_produce` per kit; the produced batch costs what the components cost. Posting a posted assembly returns it unchanged.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: assemblySchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'The location or a kit became invalid after the draft was saved',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      'The assembly is cancelled, or there is not enough stock of a component (insufficient_stock)',
    ),
  )
  async post(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: assemblyIdSchema }) id: string,
  ): Promise<AssemblyDto> {
    return toDto(await this.assemblies.post(user, id), canSeeCosts(user));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('inventory:assemble')
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: assemblySchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The assembly is posted'))
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: assemblyIdSchema }) id: string,
  ): Promise<AssemblyDto> {
    return toDto(await this.assemblies.cancel(user, id), canSeeCosts(user));
  }
}

function canSeeCosts(user: AuthenticatedUser): boolean {
  return user.permissions.includes('inventory:costs');
}

function money(value: bigint | null, showCosts: boolean): string | null {
  return showCosts && value !== null ? toMoney(value) : null;
}

function toHeader(assembly: Assembly, showCosts: boolean) {
  return {
    id: assembly.id,
    number: assemblyNumber(assembly.number),
    status: assembly.status,
    locationId: assembly.locationId,
    note: assembly.note,
    totalCost: money(assembly.totalCost, showCosts),
    createdBy: assembly.createdBy,
    postedBy: assembly.postedBy,
    postedAt: assembly.postedAt?.toISOString() ?? null,
    cancelledAt: assembly.cancelledAt?.toISOString() ?? null,
    createdAt: assembly.createdAt.toISOString(),
    updatedAt: assembly.updatedAt.toISOString(),
  };
}

function toSummaryDto(view: AssemblySummaryView, showCosts: boolean) {
  return {
    ...toHeader(view.assembly, showCosts),
    itemCount: view.itemCount,
  };
}

function toDto(view: AssemblyView, showCosts: boolean): AssemblyDto {
  return {
    ...toHeader(view.assembly, showCosts),
    items: view.items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: item.qty,
      movementId: item.movementId,
      batchId: item.batchId,
      unitCost: money(item.unitCost, showCosts),
      cost: money(item.cost, showCosts),
      components: item.components.map((c) => ({
        variantId: c.variantId,
        sku: c.sku,
        productName: c.productName,
        qtyPerKit: c.qtyPerKit,
        qty: c.qty,
        movementId: c.movementId,
        cost: money(c.cost, showCosts),
        batches: c.batches.map((b) => ({
          batchId: b.batchId,
          qty: b.qty,
          receivedAt: b.receivedAt.toISOString(),
          unitCost: money(b.unitCost, showCosts),
        })),
      })),
    })),
  };
}
