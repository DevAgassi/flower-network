import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  OnOutboxMessage,
  Outbox,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { storeThenSave } from '../storage/image-upload.js';
import { MEDIA_LIMITS, processImage } from '../storage/media-image.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { taxonPhotos, taxons } from './catalog.schema.js';

/** Topic of the message that removes a replaced or deleted photo's object. */
export const TAXON_PHOTO_DELETED_TOPIC = 'catalog.taxon-photo.deleted';
/** Permanent: the inbox is keyed by it (see the outbox rules). */
const CLEANUP_CONSUMER = 'catalog-taxon-photo-object-cleanup';

export interface TaxonPhotoDeletedPayload {
  taxonId: string;
  storageKey: string;
}

/** The photo of a taxon as the API returns it. */
export interface TaxonPhotoView {
  url: string;
  width: number;
  height: number;
}

/**
 * Photos of taxons, one each (STF-06). The only code that touches
 * `taxon_photos`. Every write takes the lock of the taxon row, which a soft
 * delete of the taxon takes too: a deleted taxon never gets a photo, and of
 * two uploads at once the later one removes the object of the earlier.
 */
@Injectable()
export class TaxonPhotoService {
  private readonly logger = new Logger(TaxonPhotoService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Outbox) private readonly outbox: AppOutbox,
    private readonly storage: ObjectStorage,
  ) {}

  /** Photos of the given taxons by taxon id; a taxon without one is absent. */
  async forTaxons(
    taxonIds: readonly string[],
  ): Promise<Map<string, TaxonPhotoView>> {
    if (!taxonIds.length) return new Map();
    const rows = await this.db
      .select()
      .from(taxonPhotos)
      .where(inArray(taxonPhotos.taxonId, [...taxonIds]));
    return new Map(
      rows.map((row) => [
        row.taxonId,
        {
          url: this.storage.publicUrl(row.storageKey),
          width: row.width,
          height: row.height,
        },
      ]),
    );
  }

  /** Stores the photo, or puts it in the place of the former one. */
  async set(taxonId: string, file: Buffer): Promise<void> {
    // Cheap check before the CPU work; repeated under the lock below.
    await this.assertLive(this.db, taxonId);
    const image = await processImage(file, MEDIA_LIMITS.taxonMaxEdge);
    const storageKey = `media/taxons/${taxonId}/${uuidv7()}.webp`;
    await storeThenSave(this.storage, this.logger, storageKey, image, () =>
      this.db.transaction(async (tx) => {
        await this.lockTaxon(tx, taxonId);
        await this.removeAll(tx, [taxonId]);
        await tx.insert(taxonPhotos).values({
          taxonId,
          storageKey,
          contentType: image.contentType,
          width: image.width,
          height: image.height,
          byteSize: image.data.length,
        });
      }),
    );
    this.outbox.notify();
  }

  /** Deletes the row now; the object goes when the outbox delivers. */
  async remove(taxonId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockTaxon(tx, taxonId);
      const removed = await this.removeAll(tx, [taxonId]);
      if (!removed) throw new NotFoundException('The taxon has no photo');
    });
    this.outbox.notify();
  }

  /**
   * Deletes the photos of the given taxons and orders the removal of their
   * objects; returns how many there were. Runs in the caller's transaction,
   * which already holds the locks of the taxon rows; the relay picks the
   * messages up after its commit.
   */
  async removeAll(
    tx: Transaction,
    taxonIds: readonly string[],
  ): Promise<number> {
    if (!taxonIds.length) return 0;
    const removed = await tx
      .delete(taxonPhotos)
      .where(inArray(taxonPhotos.taxonId, [...taxonIds]))
      .returning({
        taxonId: taxonPhotos.taxonId,
        storageKey: taxonPhotos.storageKey,
      });
    for (const { taxonId, storageKey } of removed) {
      await this.outbox.add(tx, {
        topic: TAXON_PHOTO_DELETED_TOPIC,
        key: taxonId,
        payload: { taxonId, storageKey } satisfies TaxonPhotoDeletedPayload,
      });
    }
    return removed.length;
  }

  /**
   * Deleting a missing object succeeds, so a redelivered message is harmless
   * and no inbox record is needed; a failure is retried by the relay.
   */
  @OnOutboxMessage(TAXON_PHOTO_DELETED_TOPIC, { consumer: CLEANUP_CONSUMER })
  async deleteObject(
    payload: TaxonPhotoDeletedPayload,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<void> {
    await this.storage.delete(payload.storageKey, ctx.signal);
  }

  private async assertLive(db: Database, taxonId: string): Promise<void> {
    const [row] = await db
      .select({ id: taxons.id })
      .from(taxons)
      .where(and(eq(taxons.id, taxonId), isNull(taxons.deletedAt)));
    if (!row) throw new NotFoundException('Taxon not found');
  }

  /** Locks the live taxon row until the end of the transaction. */
  private async lockTaxon(tx: Transaction, taxonId: string): Promise<void> {
    const [row] = await tx
      .select({ id: taxons.id })
      .from(taxons)
      .where(and(eq(taxons.id, taxonId), isNull(taxons.deletedAt)))
      .for('update');
    if (!row) throw new NotFoundException('Taxon not found');
  }
}
