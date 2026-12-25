import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  StandardSchemaValidationPipe,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { TRANSLATIONS_NOTE } from '../i18n/translations.contract.js';
import { RequirePermission } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { ImageUpload, type UploadedImage } from '../storage/image-upload.js';
import {
  mediaIdSchema,
  type ProductMediaDto,
  productIdSchema,
  productMediaSchema,
  type SetMediaOrderRequest,
  setMediaOrderRequestSchema,
  type UpdateMediaRequest,
  type UploadMediaFields,
  updateMediaRequestSchema,
  uploadMediaFieldsSchema,
} from './catalog.contract.js';
import { ProductMediaService } from './media.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const fieldsPipe = new StandardSchemaValidationPipe();

/** Photos of a product (CAT-05). Staff with `catalog:manage` only. */
@ApiTags('catalog')
@Controller('products/:id/media')
export class ProductMediaController {
  constructor(private readonly media: ProductMediaService) {}

  @Post()
  @RequirePermission('catalog:manage')
  @ImageUpload(5)
  @ApiOperation({
    summary: 'Upload a photo of a product',
    description:
      'JPEG, PNG or WebP up to 15 MB, detected from the bytes. Re-encoded as WebP, at most 2048 px, metadata removed; added at the end of the list. `400` carries a `code`: `unsupported_image`, `image_too_large`, `media_limit_reached` (20 per product).',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        alt: { type: 'string', maxLength: 300 },
        variantId: {
          type: 'string',
          format: 'uuid',
          description:
            'A live variant of the product; omit for the whole product',
        },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: productMediaSchema,
  })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'No file, `unsupported_image`, `image_too_large`, `media_limit_reached`, or a variant of another product',
    ),
  )
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Product not found'))
  async upload(
    @Param('id', { schema: productIdSchema }) id: string,
    @UploadedFile() file: UploadedImage | undefined,
    // Validated by hand: `@Body({ schema })` would replace the multipart
    // description of `@ApiBody` with the text fields alone.
    @Body() rawFields: unknown,
  ): Promise<ProductMediaDto> {
    if (!file) throw new BadRequestException('The file field is required');
    const fields = (await fieldsPipe.transform<unknown>(rawFields, {
      type: 'body',
      schema: uploadMediaFieldsSchema,
    })) as UploadMediaFields;
    return this.media.upload(id, file.buffer, fields);
  }

  // Declared before `:mediaId` routes so `order` is not read as an id.
  @Put('order')
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Set the display order of the photos',
    description:
      '`mediaIds` must list every photo of the product exactly once.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: productMediaSchema.array(),
  })
  @ApiResponse(
    error(HttpStatus.BAD_REQUEST, 'Missing, unknown or repeated photo ids'),
  )
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Product not found'))
  async setOrder(
    @Param('id', { schema: productIdSchema }) id: string,
    @Body({ schema: setMediaOrderRequestSchema }) body: SetMediaOrderRequest,
  ): Promise<ProductMediaDto[]> {
    return this.media.setOrder(id, body.mediaIds);
  }

  @Patch(':mediaId')
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Change the alt text, the variant or the translations of a photo',
    description: `\`variantId: null\` binds the photo to the whole product. ${TRANSLATIONS_NOTE}`,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: productMediaSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Nothing to change, a foreign variant, or unsupported_locale',
    ),
  )
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Product or photo not found'))
  async update(
    @Param('id', { schema: productIdSchema }) id: string,
    @Param('mediaId', { schema: mediaIdSchema }) mediaId: string,
    @Body({ schema: updateMediaRequestSchema }) body: UpdateMediaRequest,
  ): Promise<ProductMediaDto> {
    return await this.media.update(id, mediaId, body);
  }

  @Delete(':mediaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Delete a photo',
    description:
      'The row goes at once; the stored object is removed afterwards through the outbox.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Product or photo not found'))
  async remove(
    @Param('id', { schema: productIdSchema }) id: string,
    @Param('mediaId', { schema: mediaIdSchema }) mediaId: string,
  ): Promise<void> {
    await this.media.remove(id, mediaId);
  }
}
