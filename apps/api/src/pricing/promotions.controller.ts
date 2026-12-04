import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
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
import { PromotionsAdmin } from './promotions-admin.service.js';
import {
  type CouponCodeDto,
  couponCodePageSchema,
  type CreateCodesRequest,
  createCodesRequestSchema,
  createdCodesSchema,
  type CreatedCodesDto,
  type ListCodesQuery,
  listCodesQuerySchema,
  type ListPromotionsQuery,
  listPromotionsQuerySchema,
  type PromotionDto,
  promotionIdSchema,
  type PromotionInput,
  promotionInputSchema,
  type PromotionPageDto,
  promotionPageSchema,
  promotionSchema,
} from './promotions.contract.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const limitQuery = ApiQuery({
  name: 'limit',
  required: false,
  type: Number,
  description: `Page size, 1–${MAX_PAGE_SIZE} (default 50)`,
});
const cursorQuery = ApiQuery({
  name: 'cursor',
  required: false,
  type: String,
  format: 'uuid',
  description: '`nextCursor` of the previous page',
});

/** Promotions and coupon codes for staff with `promotions:manage` (owner, admin). */
@ApiTags('pricing')
@ApiBearerAuth()
@Controller('promotions')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsAdmin) {}

  @Get()
  @RequirePermission('promotions:manage')
  @ApiOperation({ summary: 'Promotions, newest first' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: promotionPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @limitQuery
  @cursorQuery
  @ApiQuery({
    name: 'active',
    required: false,
    type: Boolean,
    description: 'Only active (true) or only deactivated (false) promotions',
  })
  async list(
    @Query({ schema: listPromotionsQuerySchema }) query: ListPromotionsQuery,
  ): Promise<PromotionPageDto> {
    return this.promotions.list(query);
  }

  @Post()
  @RequirePermission('promotions:manage')
  @ApiOperation({
    summary: 'Create a promotion',
    description:
      'Rules (conditions, at most one per type) and actions (what it gives, at least one, at most one per type). Customers reach it through coupon codes; add them with `POST /promotions/{id}/codes`.',
  })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: promotionSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Invalid body or unknown ids'))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  async create(
    @Body({ schema: promotionInputSchema }) body: PromotionInput,
  ): Promise<PromotionDto> {
    return this.promotions.create(body);
  }

  @Get(':id')
  @RequirePermission('promotions:manage')
  @ApiOperation({ summary: 'A promotion with its rules and actions' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: promotionSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Invalid id'))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @Param('id', { schema: promotionIdSchema }) id: string,
  ): Promise<PromotionDto> {
    return this.promotions.get(id);
  }

  @Put(':id')
  @RequirePermission('promotions:manage')
  @ApiOperation({
    summary: 'Replace a promotion',
    description:
      'Fields, rules and actions are replaced as a whole. Deactivate with `active: false`; promotions are never deleted.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: promotionSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Invalid body or unknown ids'))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async update(
    @Param('id', { schema: promotionIdSchema }) id: string,
    @Body({ schema: promotionInputSchema }) body: PromotionInput,
  ): Promise<PromotionDto> {
    return this.promotions.update(id, body);
  }

  @Get(':id/codes')
  @RequirePermission('promotions:manage')
  @ApiOperation({ summary: 'Coupon codes of a promotion, newest first' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: couponCodePageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @limitQuery
  @cursorQuery
  async listCodes(
    @Param('id', { schema: promotionIdSchema }) id: string,
    @Query({ schema: listCodesQuerySchema }) query: ListCodesQuery,
  ): Promise<{ items: CouponCodeDto[]; nextCursor: string | null }> {
    return this.promotions.listCodes(id, query);
  }

  @Post(':id/codes')
  @RequirePermission('promotions:manage')
  @ApiOperation({
    summary: 'Add one coupon code or a batch of random ones',
    description:
      'Either `code` (normalized to upper case) or `batch` `{ count ≤ 1000, prefix?, usageLimit? }`: random codes of the prefix plus 10 characters.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: createdCodesSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, '`COUPON_CODE_TAKEN`'))
  async createCodes(
    @Param('id', { schema: promotionIdSchema }) id: string,
    @Body({ schema: createCodesRequestSchema }) body: CreateCodesRequest,
  ): Promise<CreatedCodesDto> {
    return { codes: await this.promotions.createCodes(id, body) };
  }

  @Delete(':id/codes/:codeId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('promotions:manage')
  @ApiOperation({
    summary: 'Delete a coupon code that was never redeemed',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'The code has been redeemed'))
  async deleteCode(
    @Param('id', { schema: promotionIdSchema }) id: string,
    @Param('codeId', { schema: promotionIdSchema }) codeId: string,
  ): Promise<void> {
    await this.promotions.deleteCode(id, codeId);
  }
}
