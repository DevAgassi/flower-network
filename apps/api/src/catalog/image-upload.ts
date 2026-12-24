import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  type Logger,
  type NestInterceptor,
  PayloadTooLargeException,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, type Observable, throwError } from 'rxjs';
import type { ObjectStorage } from '../storage/object-storage.js';
import {
  MEDIA_LIMITS,
  MediaRejectedException,
  type ProcessedImage,
} from './media-image.js';

// What every photo upload of the catalog shares: the multipart route and the
// order "object first, row second". Products (CAT-05) and taxons (STF-06).

/** The part of a multer file the controllers use (memory storage). */
export interface UploadedImage {
  buffer: Buffer;
}

/**
 * Multer reports an oversized file as 413; the admin expects the same 400
 * with `code: image_too_large` that the image check gives.
 */
@Injectable()
class FileTooLargeInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(
        catchError((err: unknown) =>
          throwError(() =>
            err instanceof PayloadTooLargeException
              ? new MediaRejectedException(
                  'image_too_large',
                  `The file is larger than ${MEDIA_LIMITS.maxBytes / 1024 / 1024} MB`,
                )
              : err,
          ),
        ),
      );
  }
}

/** One image in the multipart field `file`, plus up to `fields` text fields. */
export const ImageUpload = (fields = 0) =>
  applyDecorators(
    UseInterceptors(
      FileTooLargeInterceptor,
      FileInterceptor('file', {
        limits: { fileSize: MEDIA_LIMITS.maxBytes, files: 1, fields },
      }),
    ),
  );

/**
 * Stores the object, then runs `save`, which writes the row in a transaction:
 * a row never points at nothing. Only a refusal (an `HttpException`: limit,
 * owner gone) surely rolled back, and then the object is deleted again. Any
 * other error may come after a COMMIT whose reply was lost, so the object is
 * kept.
 */
export async function storeThenSave<T>(
  storage: ObjectStorage,
  logger: Logger,
  key: string,
  image: ProcessedImage,
  save: () => Promise<T>,
): Promise<T> {
  await storage.put({
    key,
    body: image.data,
    contentType: image.contentType,
  });
  try {
    return await save();
  } catch (error) {
    if (!(error instanceof HttpException)) {
      logger.warn(
        `Upload of ${key} failed after the object was stored; the object is kept`,
      );
      throw error;
    }
    await storage.delete(key).catch((cleanupError: unknown) => {
      logger.warn(
        `Object ${key} of a failed upload was not deleted: ${
          cleanupError instanceof Error
            ? cleanupError.message
            : String(cleanupError)
        }`,
      );
    });
    throw error;
  }
}
