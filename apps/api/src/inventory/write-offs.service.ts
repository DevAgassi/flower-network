import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import type { BatchShare } from './batch-plan.js';
import {
  stockBatchConsumptions,
  stockBatches,
  type WriteOff,
  type WriteOffItem,
  writeOffItems,
  type WriteOffReason,
  writeOffs,
  type WriteOffStatus,
} from './inventory.schema.js';
import { StockLedger } from './stock-ledger.service.js';
import {
  assertNoteForOther,
  ledgerOrder,
  shareCost,
  writeOffTotal,
} from './write-off-lines.js';

export interface WriteOffLineInput {
  variantId: string;
  qty: number;
  reason: WriteOffReason;
  batchId?: string;
}

export interface NewWriteOff {
  locationId: string;
  note?: string;
  items: WriteOffLineInput[];
}

export interface WriteOffChanges {
  locationId?: string;
  note?: string | null;
  items?: WriteOffLineInput[];
}

export interface WriteOffItemView extends WriteOffItem {
  sku: string;
  productName: string;
  /** Consumed shares; empty until posted. */
  batches: BatchShare[];
}

export interface WriteOffView {
  writeOff: WriteOff;
  items: WriteOffItemView[];
}

export interface WriteOffSummaryView {
  writeOff: WriteOff;
  itemCount: number;
}

/**
 * Write-offs: a draft is edited, then posted once. Posting writes `write_off`
 * movements through `StockLedger` in the same transaction that marks the
 * document `posted`. Every change takes the write-off row lock, so edits,
 * cancellation and posting never interleave.
 */
@Injectable()
export class WriteOffsService {
  private readonly logger = new Logger(WriteOffsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly ledger: StockLedger,
    private readonly locations: LocationsService,
    private readonly catalog: CatalogService,
  ) {}

  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      status?: WriteOffStatus;
      locationId?: string;
    },
  ): Promise<{ items: WriteOffSummaryView[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(writeOffs)
      .where(
        and(
          query.status ? eq(writeOffs.status, query.status) : undefined,
          query.locationId
            ? eq(writeOffs.locationId, query.locationId)
            : undefined,
          scope === 'all'
            ? undefined
            : inArray(writeOffs.locationId, [...scope]),
          query.cursor ? lt(writeOffs.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(writeOffs.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const ids = page.items.map((r) => r.id);
    const counts = ids.length
      ? await this.db
          .select({
            writeOffId: writeOffItems.writeOffId,
            count: sql<number>`count(*)::int`,
          })
          .from(writeOffItems)
          .where(inArray(writeOffItems.writeOffId, ids))
          .groupBy(writeOffItems.writeOffId)
      : [];
    const countOf = new Map(counts.map((c) => [c.writeOffId, c.count]));
    return {
      items: page.items.map((writeOff) => ({
        writeOff,
        itemCount: countOf.get(writeOff.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<WriteOffView> {
    const [writeOff] = await this.db
      .select()
      .from(writeOffs)
      .where(eq(writeOffs.id, id));
    if (!writeOff) throw new NotFoundException('Write-off not found');
    assertLocationAccess(user, writeOff.locationId);
    return this.view(this.db, writeOff);
  }

  async create(
    user: AuthenticatedUser,
    input: NewWriteOff,
  ): Promise<WriteOffView> {
    assertLocationAccess(user, input.locationId);
    await this.validate({
      locationId: input.locationId,
      note: input.note,
      lines: input.items,
    });
    const writeOff = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(writeOffs)
        .values({
          locationId: input.locationId,
          note: input.note ?? null,
          createdBy: user.id,
        })
        .returning();
      await insertItems(tx, row.id, input.items);
      return row;
    });
    this.logger.log(`Write-off ${writeOff.id} (WO-${writeOff.number}) drafted`);
    return this.view(this.db, writeOff);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    changes: WriteOffChanges,
  ): Promise<WriteOffView> {
    const writeOff = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status !== 'draft') {
        throw new ConflictException(
          `Write-off is ${current.status}, only a draft can be changed`,
        );
      }
      const next = {
        locationId: changes.locationId ?? current.locationId,
        note: changes.note === undefined ? current.note : changes.note,
      };
      if (next.locationId !== current.locationId) {
        assertLocationAccess(user, next.locationId);
      }
      const lines = changes.items ?? (await loadItems(tx, id));
      await this.validate({ ...next, lines }, tx);
      if (changes.items) {
        await tx.delete(writeOffItems).where(eq(writeOffItems.writeOffId, id));
        await insertItems(tx, id, changes.items);
      }
      const [row] = await tx
        .update(writeOffs)
        .set({ locationId: next.locationId, note: next.note })
        .where(eq(writeOffs.id, id))
        .returning();
      return row;
    });
    this.logger.log(`Write-off ${id} changed`);
    return this.view(this.db, writeOff);
  }

  /**
   * Posts a draft. Idempotent: a posted write-off is returned as it is and
   * nothing is written; a cancelled one is `409`.
   */
  async post(user: AuthenticatedUser, id: string): Promise<WriteOffView> {
    const { writeOff, posted } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') {
        return { writeOff: current, posted: false };
      }
      if (current.status === 'cancelled') {
        throw new ConflictException('Write-off is cancelled');
      }
      const lines = await loadItems(tx, id);
      await this.validate(
        { locationId: current.locationId, note: current.note, lines },
        tx,
      );
      // Pinned lines first, so a FIFO line cannot eat the chosen batch.
      const ordered = ledgerOrder(lines);
      const movements = await this.ledger.applyMovements(
        tx,
        { type: 'write_off', id },
        user.id,
        ordered.map((line) => ({
          locationId: current.locationId,
          variantId: line.variantId,
          type: 'write_off' as const,
          qty: -line.qty,
          reason: line.reason,
          ...(line.batchId ? { batchId: line.batchId } : {}),
        })),
      );
      const costs: bigint[] = [];
      for (const [i, line] of ordered.entries()) {
        const cost = shareCost(movements[i].batches);
        costs.push(cost);
        await tx
          .update(writeOffItems)
          .set({ movementId: movements[i].id, cost })
          .where(eq(writeOffItems.id, line.id));
      }
      const [row] = await tx
        .update(writeOffs)
        .set({
          status: 'posted',
          postedAt: new Date(),
          postedBy: user.id,
          totalCost: writeOffTotal(costs),
        })
        .where(eq(writeOffs.id, id))
        .returning();
      return { writeOff: row, posted: true };
    });
    if (posted) {
      this.logger.log(`Write-off ${id} (WO-${writeOff.number}) posted`);
    }
    return this.view(this.db, writeOff);
  }

  /** Cancels a draft; cancelling a cancelled write-off is a no-op, a posted one `409`. */
  async cancel(user: AuthenticatedUser, id: string): Promise<WriteOffView> {
    const { writeOff, cancelled } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') {
        throw new ConflictException('A posted write-off cannot be cancelled');
      }
      if (current.status === 'cancelled') {
        return { writeOff: current, cancelled: false };
      }
      const [row] = await tx
        .update(writeOffs)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(eq(writeOffs.id, id))
        .returning();
      return { writeOff: row, cancelled: true };
    });
    if (cancelled) this.logger.log(`Write-off ${id} cancelled`);
    return this.view(this.db, writeOff);
  }

  /** Locks the write-off row `FOR UPDATE`; `404` when it does not exist. */
  private async lock(tx: Transaction, id: string): Promise<WriteOff> {
    const [row] = await tx
      .select()
      .from(writeOffs)
      .where(eq(writeOffs.id, id))
      .for('update');
    if (!row) throw new NotFoundException('Write-off not found');
    return row;
  }

  /**
   * What must hold at every save and again at posting; all `400`. Inside a
   * transaction pass `tx`: the checks then run on the connection that holds
   * the write-off lock instead of taking a second one from the pool, which
   * could starve the pool under parallel postings. Stock is not checked here:
   * the ledger answers `409` at posting.
   */
  private async validate(
    input: {
      locationId: string;
      note: string | null | undefined;
      lines: readonly {
        variantId: string;
        reason: string;
        batchId?: string | null;
      }[];
    },
    db: Database | Transaction = this.db,
  ): Promise<void> {
    await this.locations.assertActive([input.locationId], db);
    assertNoteForOther(input.lines, input.note);
    // Soft-deleted variants are allowed: withdrawn goods get written off.
    const variantIds = [...new Set(input.lines.map((l) => l.variantId))];
    const known = await this.catalog.variantSummaries(variantIds, db);
    const unknown = variantIds.filter((id) => !known.has(id));
    if (unknown.length) {
      throw new BadRequestException(`Unknown variants: ${unknown.join(', ')}`);
    }
    await assertBatches(db, input.locationId, input.lines);
  }

  private async view(
    db: Database | Transaction,
    writeOff: WriteOff,
  ): Promise<WriteOffView> {
    const items = await loadItems(db, writeOff.id);
    const movementIds = items.flatMap((i) =>
      i.movementId ? [i.movementId] : [],
    );
    const [summaries, shares] = await Promise.all([
      this.catalog.variantSummaries(
        items.map((i) => i.variantId),
        db,
      ),
      loadShares(db, movementIds),
    ]);
    return {
      writeOff,
      items: items.map((item) => ({
        ...item,
        sku: summaries.get(item.variantId)?.sku ?? '',
        productName: summaries.get(item.variantId)?.productName ?? '',
        batches: item.movementId ? (shares.get(item.movementId) ?? []) : [],
      })),
    };
  }
}

/** A named batch must belong to the line's location and variant and be open: `400`. */
async function assertBatches(
  db: Database | Transaction,
  locationId: string,
  lines: readonly { variantId: string; batchId?: string | null }[],
): Promise<void> {
  const ids = [
    ...new Set(lines.flatMap((l) => (l.batchId ? [l.batchId] : []))),
  ];
  if (!ids.length) return;
  const rows = await db
    .select({
      id: stockBatches.id,
      locationId: stockBatches.locationId,
      variantId: stockBatches.variantId,
      qtyRemaining: stockBatches.qtyRemaining,
    })
    .from(stockBatches)
    .where(inArray(stockBatches.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const bad = new Set<string>();
  for (const line of lines) {
    if (!line.batchId) continue;
    const batch = byId.get(line.batchId);
    if (
      !batch ||
      batch.locationId !== locationId ||
      batch.variantId !== line.variantId ||
      batch.qtyRemaining <= 0
    ) {
      bad.add(line.batchId);
    }
  }
  if (bad.size) {
    throw new BadRequestException(
      `Batches that are unknown, closed or of another location or variant: ${[...bad].join(', ')}`,
    );
  }
}

function loadItems(
  db: Database | Transaction,
  writeOffId: string,
): Promise<WriteOffItem[]> {
  return db
    .select()
    .from(writeOffItems)
    .where(eq(writeOffItems.writeOffId, writeOffId))
    .orderBy(writeOffItems.position);
}

/** Consumed shares per movement. */
async function loadShares(
  db: Database | Transaction,
  movementIds: readonly string[],
): Promise<Map<string, BatchShare[]>> {
  const result = new Map<string, BatchShare[]>();
  if (!movementIds.length) return result;
  const rows = await db
    .select({
      movementId: stockBatchConsumptions.movementId,
      batchId: stockBatchConsumptions.batchId,
      qty: stockBatchConsumptions.qty,
      receivedAt: stockBatches.receivedAt,
      unitCost: stockBatches.unitCost,
    })
    .from(stockBatchConsumptions)
    .innerJoin(
      stockBatches,
      eq(stockBatches.id, stockBatchConsumptions.batchId),
    )
    .where(inArray(stockBatchConsumptions.movementId, [...movementIds]))
    .orderBy(stockBatches.receivedAt, stockBatches.id);
  for (const { movementId, ...share } of rows) {
    const list = result.get(movementId) ?? [];
    list.push(share);
    result.set(movementId, list);
  }
  return result;
}

async function insertItems(
  tx: Transaction,
  writeOffId: string,
  lines: readonly WriteOffLineInput[],
): Promise<void> {
  await tx.insert(writeOffItems).values(
    lines.map((line, position) => ({
      writeOffId,
      position,
      variantId: line.variantId,
      qty: line.qty,
      reason: line.reason,
      batchId: line.batchId ?? null,
    })),
  );
}
