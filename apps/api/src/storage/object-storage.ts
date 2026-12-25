import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';

/** Keys of objects that anyone may read (the bucket policy covers this prefix). */
export const PUBLIC_PREFIX = 'media/';

/** At most this many keys per DeleteObjects request (S3 limit). */
const DELETE_BATCH = 1000;

export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  /** Defaults to one year, immutable: keys are never reused. */
  cacheControl?: string;
}

/**
 * Files in an S3-compatible bucket (RustFS locally, ADR-11). The only code
 * that talks to the storage; modules keep the key and build URLs with
 * `publicUrl()`. Objects under `media/` are public, so no signed URLs.
 */
@Injectable()
export class ObjectStorage implements OnApplicationShutdown {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string;

  constructor(config: AppConfigService) {
    this.bucket = config.get('S3_BUCKET', { infer: true });
    this.publicBaseUrl = config.get('S3_PUBLIC_URL', { infer: true });
    this.client = new S3Client({
      endpoint: config.get('S3_ENDPOINT', { infer: true }),
      region: config.get('S3_REGION', { infer: true }),
      forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY', { infer: true }),
        secretAccessKey: config.get('S3_SECRET_KEY', { infer: true }),
      },
      // SDK defaults since 3.729 add CRC checksums to every upload, which
      // several S3-compatible services reject; send them only when required.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 3,
    });
  }

  async put(input: PutObjectInput): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.body.length,
        CacheControl:
          input.cacheControl ?? 'public, max-age=31536000, immutable',
      }),
    );
  }

  /** Deleting a missing key succeeds (S3 semantics), so retries are safe. */
  async delete(key: string, signal?: AbortSignal): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      { abortSignal: signal },
    );
  }

  /** Deletes many keys; throws when the storage reports any key as failed. */
  async deleteMany(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      const batch = keys.slice(i, i + DELETE_BATCH);
      const result = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      const failed = result.Errors ?? [];
      if (failed.length) {
        throw new Error(
          `Could not delete ${failed.length} object(s), first: ${failed[0]?.Key} (${failed[0]?.Code})`,
        );
      }
    }
  }

  /**
   * Throws when the storage does not answer or has no such bucket. A 403 is
   * an answer: keys that may only write objects cannot look at the bucket.
   */
  async ping(signal?: AbortSignal): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }), {
        abortSignal: signal,
      });
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 403
      ) {
        return;
      }
      throw error;
    }
  }

  /** Anonymous URL of a public object. */
  publicUrl(key: string): string {
    if (!key.startsWith(PUBLIC_PREFIX)) {
      throw new Error(`Key "${key}" is not under ${PUBLIC_PREFIX}`);
    }
    return `${this.publicBaseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  onApplicationShutdown(): void {
    this.client.destroy();
  }
}
