import {
  ConflictException,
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
import { and, asc, count, eq, inArray, or, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { storeThenSave } from '../storage/image-upload.js';
import {
  MEDIA_LIMITS,
  MediaRejectedException,
  processImage,
} from '../storage/media-image.js';
import { ObjectStorage } from '../storage/object-storage.js';
import {
  type ContentMedia,
  contentMedia,
  contentPages,
  contentRevisions,
} from './content.schema.js';

/** Topic of the message that removes the object of a deleted photo. */
export const CONTENT_MEDIA_DELETED_TOPIC = 'content.media.deleted';
/** Permanent: the inbox is keyed by it (see the outbox rules). */
const CLEANUP_CONSUMER = 'content-media-object-cleanup';

export interface ContentMediaDeletedPayload {
  pageId: string;
  storageKey: string;
}

export interface MediaView {
  id: string;
  url: string;
  width: number;
  height: number;
}

/**
 * Photos of content pages (CNT-01). Every write takes the lock of the page
 * row, the same lock a save of the draft takes: a photo is never deleted
 * while a block that shows it is being saved.
 */
@Injectable()
export class ContentMediaService {
  private readonly logger = new Logger(ContentMediaService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Outbox) private readonly outbox: AppOutbox,
    private readonly storage: ObjectStorage,
  ) {}

  /** Every photo of a page, in the order of upload. */
  async ofPage(pageId: string): Promise<MediaView[]> {
    const rows = await this.db
      .select()
      .from(contentMedia)
      .where(eq(contentMedia.pageId, pageId))
      .orderBy(asc(contentMedia.id));
    return rows.map((row) => this.view(row));
  }

  /** The given photos by id; one that is gone is absent. */
  async byIds(ids: readonly string[]): Promise<Map<string, MediaView>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select()
      .from(contentMedia)
      .where(inArray(contentMedia.id, [...ids]));
    return new Map(rows.map((row) => [row.id, this.view(row)]));
  }

  async upload(pageId: string, file: Buffer): Promise<MediaView> {
    // Cheap check before the CPU work; repeated under the lock below.
    await this.db.transaction((tx) => this.assertCanAdd(tx, pageId, false));
    const image = await processImage(file);
    const id = uuidv7();
    const storageKey = `media/content/${pageId}/${id}.webp`;
    const row = await storeThenSave(
      this.storage,
      this.logger,
      storageKey,
      image,
      () =>
        this.db.transaction(async (tx) => {
          await this.assertCanAdd(tx, pageId, true);
          const [inserted] = await tx
            .insert(contentMedia)
            .values({
              id,
              pageId,
              storageKey,
              contentType: image.contentType,
              width: image.width,
              height: image.height,
              byteSize: image.data.length,
            })
            .returning();
          return inserted;
        }),
    );
    return this.view(row);
  }

  /** Deletes a photo that neither the draft nor any revision shows. */
  async remove(pageId: string, mediaId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockPage(tx, pageId);
      const [used] = await tx
        .select({ id: contentPages.id })
        .from(contentPages)
        .leftJoin(
          contentRevisions,
          eq(contentRevisions.pageId, contentPages.id),
        )
        .where(
          and(
            eq(contentPages.id, pageId),
            // An id is unique, so finding it in the text of the JSON is enough.
            or(
              sql`position(${mediaId} in ${contentPages.draft}::text) > 0`,
              sql`position(${mediaId} in ${contentRevisions.content}::text) > 0`,
            ),
          ),
        )
        .limit(1);
      if (used) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'The draft or a published revision shows this photo',
          code: 'media_in_use',
        });
      }
      const removed = await this.delete(tx, pageId, mediaId);
      if (!removed) throw new NotFoundException('Photo not found');
    });
    this.notify();
  }

  /** Deletes every photo of a page. Runs in the caller's transaction, which holds the lock of the page. */
  async removeAll(tx: Transaction, pageId: string): Promise<void> {
    await this.delete(tx, pageId);
  }

  /** Wakes the relay; call it after the commit of `removeAll`. */
  notify(): void {
    this.outbox.notify();
  }

  /**
   * Deleting a missing object succeeds, so a redelivered message is harmless
   * and no inbox record is needed; a failure is retried by the relay.
   */
  @OnOutboxMessage(CONTENT_MEDIA_DELETED_TOPIC, { consumer: CLEANUP_CONSUMER })
  async deleteObject(
    payload: ContentMediaDeletedPayload,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<void> {
    await this.storage.delete(payload.storageKey, ctx.signal);
  }

  /** Deletes the rows and orders the removal of their objects; returns how many there were. */
  private async delete(
    tx: Transaction,
    pageId: string,
    mediaId?: string,
  ): Promise<number> {
    const removed = await tx
      .delete(contentMedia)
      .where(
        and(
          eq(contentMedia.pageId, pageId),
          mediaId ? eq(contentMedia.id, mediaId) : undefined,
        ),
      )
      .returning({ storageKey: contentMedia.storageKey });
    for (const { storageKey } of removed) {
      await this.outbox.add(tx, {
        topic: CONTENT_MEDIA_DELETED_TOPIC,
        key: pageId,
        payload: { pageId, storageKey } satisfies ContentMediaDeletedPayload,
      });
    }
    return removed.length;
  }

  private async assertCanAdd(
    tx: Transaction,
    pageId: string,
    lock: boolean,
  ): Promise<void> {
    await this.lockPage(tx, pageId, lock);
    const [{ photos }] = await tx
      .select({ photos: count() })
      .from(contentMedia)
      .where(eq(contentMedia.pageId, pageId));
    if (photos >= MEDIA_LIMITS.perContentPage) {
      throw new MediaRejectedException(
        'media_limit_reached',
        `A page can have at most ${MEDIA_LIMITS.perContentPage} photos`,
      );
    }
  }

  private async lockPage(
    tx: Transaction,
    pageId: string,
    lock = true,
  ): Promise<void> {
    const query = tx
      .select({ id: contentPages.id })
      .from(contentPages)
      .where(eq(contentPages.id, pageId));
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw new NotFoundException('Page not found');
  }

  private view({ id, storageKey, width, height }: ContentMedia): MediaView {
    return { id, url: this.storage.publicUrl(storageKey), width, height };
  }
}
