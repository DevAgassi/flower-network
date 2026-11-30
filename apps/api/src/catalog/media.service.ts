import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  OnOutboxMessage,
  Outbox,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  readTranslations,
  type Translations,
  type TranslationsPatch,
  writeTranslations,
} from '../i18n/content-translations.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import {
  type ProductMedia,
  productMedia,
  products,
  productVariants,
} from './catalog.schema.js';
import { MEDIA_TRANSLATIONS } from './catalog.translations.js';
import {
  MEDIA_LIMITS,
  MediaRejectedException,
  processImage,
} from './media-image.js';

/** Topic of the message that removes a deleted photo's object from S3. */
export const MEDIA_DELETED_TOPIC = 'catalog.media.deleted';
/** Permanent: the inbox is keyed by it (see the outbox rules). */
const CLEANUP_CONSUMER = 'catalog-media-object-cleanup';

export interface MediaDeletedPayload {
  mediaId: string;
  productId: string;
  storageKey: string;
}

/** A photo as the API returns it. */
export interface ProductMediaView {
  id: string;
  url: string;
  width: number;
  height: number;
  alt: string | null;
  variantId: string | null;
  position: number;
  /** Stored translations of the alt text by locale (PLT-16). */
  translations: Translations<'alt'>;
}

export interface MediaFields {
  alt?: string | null;
  /** `null` binds the photo to the whole product. */
  variantId?: string | null;
  translations?: TranslationsPatch<'alt'>;
}

const byPosition = [asc(productMedia.position), asc(productMedia.id)];

/** Trimmed alt text; empty means none. */
function normalizeAlt(alt: string | null | undefined): string | null {
  const value = alt?.trim();
  return value ? value : null;
}

/**
 * Product photos (CAT-05). The only code that touches `product_media`; the
 * bytes live in S3 through `ObjectStorage`. Every write takes the product row
 * lock, the same lock variant writes take, so the 20-photo limit and the
 * "variant of this product" rule hold under concurrent requests.
 */
@Injectable()
export class ProductMediaService {
  private readonly logger = new Logger(ProductMediaService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Outbox) private readonly outbox: AppOutbox,
    private readonly storage: ObjectStorage,
    private readonly contentLocales: ContentLocales,
  ) {}

  /** Photos of the given products in display order, by product id. */
  async forProducts(
    productIds: readonly string[],
  ): Promise<Map<string, ProductMediaView[]>> {
    const result = new Map<string, ProductMediaView[]>();
    if (!productIds.length) return result;
    const rows = await this.db
      .select()
      .from(productMedia)
      .where(inArray(productMedia.productId, [...productIds]))
      .orderBy(...byPosition);
    for (const view of await this.views(rows)) {
      const list = result.get(view.productId) ?? [];
      list.push(view.media);
      result.set(view.productId, list);
    }
    return result;
  }

  /**
   * Validates and re-encodes the file, stores the object, then inserts the
   * row at the end of the list. The object is written first so a row never
   * points at nothing; when the insert fails the object is deleted again.
   */
  async upload(
    productId: string,
    file: Buffer,
    fields: MediaFields,
  ): Promise<ProductMediaView> {
    // Cheap checks before the CPU work; repeated under the lock below.
    await this.db.transaction(async (tx) => {
      await this.assertCanAdd(tx, productId, fields.variantId ?? null);
    });
    const image = await processImage(file);
    const id = uuidv7();
    const storageKey = `media/products/${productId}/${id}.webp`;
    await this.storage.put({
      key: storageKey,
      body: image.data,
      contentType: image.contentType,
    });
    try {
      const row = await this.db.transaction(async (tx) => {
        const position = await this.assertCanAdd(
          tx,
          productId,
          fields.variantId ?? null,
          true,
        );
        const [inserted] = await tx
          .insert(productMedia)
          .values({
            id,
            productId,
            variantId: fields.variantId ?? null,
            storageKey,
            contentType: image.contentType,
            width: image.width,
            height: image.height,
            byteSize: image.data.length,
            alt: normalizeAlt(fields.alt),
            position,
          })
          .returning();
        return inserted;
      });
      return this.view(row, {});
    } catch (error) {
      // Only a refusal (limit, variant, product gone) surely rolled back. Any
      // other error may come after a COMMIT whose reply was lost, and then
      // deleting the object would leave a row pointing at nothing.
      if (!(error instanceof HttpException)) {
        this.logger.warn(
          `Upload of ${storageKey} failed after the object was stored; the object is kept`,
        );
        throw error;
      }
      await this.storage.delete(storageKey).catch((cleanupError: unknown) => {
        this.logger.warn(
          `Object ${storageKey} of a failed upload was not deleted: ${
            cleanupError instanceof Error
              ? cleanupError.message
              : String(cleanupError)
          }`,
        );
      });
      throw error;
    }
  }

  async update(
    productId: string,
    mediaId: string,
    fields: MediaFields,
  ): Promise<ProductMediaView> {
    const translationChanges = this.contentLocales.changes(
      fields.translations,
      MEDIA_TRANSLATIONS.fields,
    );
    const row = await this.db.transaction(async (tx) => {
      await this.lockProduct(tx, productId);
      if (fields.variantId) {
        await this.assertVariantOf(tx, productId, fields.variantId);
      }
      const [updated] = await tx
        .update(productMedia)
        .set({
          ...(fields.alt !== undefined && { alt: normalizeAlt(fields.alt) }),
          ...(fields.variantId !== undefined && {
            variantId: fields.variantId,
          }),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(productMedia.id, mediaId),
            eq(productMedia.productId, productId),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundException('Photo not found');
      await writeTranslations(
        tx,
        MEDIA_TRANSLATIONS,
        mediaId,
        translationChanges,
      );
      return updated;
    });
    const [view] = await this.views([row]);
    return view.media;
  }

  /** Sets the display order; `mediaIds` must list every photo exactly once. */
  async setOrder(
    productId: string,
    mediaIds: readonly string[],
  ): Promise<ProductMediaView[]> {
    const rows = await this.db.transaction(async (tx) => {
      await this.lockProduct(tx, productId);
      const current = await tx
        .select({ id: productMedia.id })
        .from(productMedia)
        .where(eq(productMedia.productId, productId));
      const known = new Set(current.map((r) => r.id));
      const given = new Set(mediaIds);
      if (
        given.size !== mediaIds.length ||
        given.size !== known.size ||
        mediaIds.some((id) => !known.has(id))
      ) {
        throw new BadRequestException(
          'mediaIds must list every photo of the product exactly once',
        );
      }
      for (const [position, id] of mediaIds.entries()) {
        await tx
          .update(productMedia)
          .set({ position })
          .where(eq(productMedia.id, id));
      }
      return tx
        .select()
        .from(productMedia)
        .where(eq(productMedia.productId, productId))
        .orderBy(...byPosition);
    });
    return (await this.views(rows)).map((v) => v.media);
  }

  /** Deletes the row now; the object goes when the outbox delivers. */
  async remove(productId: string, mediaId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockProduct(tx, productId);
      const [deleted] = await tx
        .delete(productMedia)
        .where(
          and(
            eq(productMedia.id, mediaId),
            eq(productMedia.productId, productId),
          ),
        )
        .returning({ storageKey: productMedia.storageKey });
      if (!deleted) throw new NotFoundException('Photo not found');
      await this.outbox.add(tx, {
        topic: MEDIA_DELETED_TOPIC,
        key: productId,
        payload: {
          mediaId,
          productId,
          storageKey: deleted.storageKey,
        } satisfies MediaDeletedPayload,
      });
    });
    this.outbox.notify();
  }

  /**
   * Moves the photos of a variant being deleted to the product level. Runs
   * in the caller's transaction, which already holds the product lock.
   */
  async detachVariant(tx: Transaction, variantId: string): Promise<void> {
    await tx
      .update(productMedia)
      .set({ variantId: null })
      .where(eq(productMedia.variantId, variantId));
  }

  /**
   * Deleting a missing object succeeds, so a redelivered message is
   * harmless and no inbox record is needed; a failure is retried by the relay.
   */
  @OnOutboxMessage(MEDIA_DELETED_TOPIC, { consumer: CLEANUP_CONSUMER })
  async deleteObject(
    payload: MediaDeletedPayload,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<void> {
    await this.storage.delete(payload.storageKey, ctx.signal);
  }

  /**
   * Checks that one more photo fits: live product, a live variant of it if
   * given, fewer than the limit. With `lock`, takes the product lock first.
   * Returns the position for the new photo (after the last one).
   */
  private async assertCanAdd(
    tx: Transaction,
    productId: string,
    variantId: string | null,
    lock = false,
  ): Promise<number> {
    if (lock) await this.lockProduct(tx, productId);
    else await this.assertLiveProduct(tx, productId);
    if (variantId) await this.assertVariantOf(tx, productId, variantId);
    const [stats] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        last: sql<number | null>`max(${productMedia.position})`,
      })
      .from(productMedia)
      .where(eq(productMedia.productId, productId));
    if ((stats?.count ?? 0) >= MEDIA_LIMITS.perProduct) {
      throw new MediaRejectedException(
        'media_limit_reached',
        `A product can have at most ${MEDIA_LIMITS.perProduct} photos`,
      );
    }
    return stats?.last === null || stats?.last === undefined
      ? 0
      : stats.last + 1;
  }

  private async assertLiveProduct(
    tx: Transaction,
    productId: string,
  ): Promise<void> {
    const [row] = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, productId), isNull(products.deletedAt)));
    if (!row) throw new NotFoundException('Product not found');
  }

  /** Locks the live product row until the end of the transaction. */
  private async lockProduct(tx: Transaction, productId: string): Promise<void> {
    const [row] = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, productId), isNull(products.deletedAt)))
      .for('update');
    if (!row) throw new NotFoundException('Product not found');
  }

  /** The database refuses another product's variant too; this gives a 400. */
  private async assertVariantOf(
    tx: Transaction,
    productId: string,
    variantId: string,
  ): Promise<void> {
    const [row] = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.id, variantId),
          eq(productVariants.productId, productId),
          isNull(productVariants.deletedAt),
        ),
      );
    if (!row) {
      throw new BadRequestException(
        'variantId must be a live variant of this product',
      );
    }
  }

  /** API views of the rows, with their translations, in the given order. */
  private async views(
    rows: ProductMedia[],
  ): Promise<{ productId: string; media: ProductMediaView }[]> {
    const translations = await readTranslations(
      this.db,
      MEDIA_TRANSLATIONS,
      rows.map((r) => r.id),
    );
    return rows.map((row) => ({
      productId: row.productId,
      media: this.view(row, translations.get(row.id) ?? {}),
    }));
  }

  private view(
    row: ProductMedia,
    translations: Translations<'alt'>,
  ): ProductMediaView {
    return {
      id: row.id,
      url: this.storage.publicUrl(row.storageKey),
      width: row.width,
      height: row.height,
      alt: row.alt,
      variantId: row.variantId,
      position: row.position,
      translations,
    };
  }
}
