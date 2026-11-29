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
import { loadCreatedBatches, loadShares } from './batch-shares.js';
import {
  costTotals,
  difference,
  type LatestBatch,
  movingLines,
  resolveLatestBatches,
} from './count-lines.js';
import {
  locationStocks,
  type StockCount,
  type StockCountItem,
  stockBatches,
  stockCountItems,
  stockCounts,
  type StockCountStatus,
} from './inventory.schema.js';
import { StockLedger } from './stock-ledger.service.js';
import { shareCost } from './write-off-lines.js';

export interface StockCountLineInput {
  variantId: string;
  countedQty: number;
  reason?: string;
}

export interface NewStockCount {
  locationId: string;
  note?: string;
  items: StockCountLineInput[];
}

export interface StockCountChanges {
  locationId?: string;
  note?: string | null;
  items?: StockCountLineInput[];
}

export interface StockCountItemView extends StockCountItem {
  sku: string;
  productName: string;
  /**
   * Consumed shares of a shortage, or the batch a surplus created; empty in a
   * draft and for lines without a difference.
   */
  batches: BatchShare[];
}

export interface StockCountView {
  count: StockCount;
  items: StockCountItemView[];
}

export interface StockCountSummaryView {
  count: StockCount;
  itemCount: number;
}

/**
 * Stock counts: lines are saved with a snapshot of the expected quantity, then
 * the draft is posted once. Posting applies `counted - expected` per line
 * through `StockLedger` in the transaction that marks the document `posted`.
 * Every change takes the count row lock, so edits, cancellation and posting
 * never interleave.
 */
@Injectable()
export class StockCountsService {
  private readonly logger = new Logger(StockCountsService.name);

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
      status?: StockCountStatus;
      locationId?: string;
    },
  ): Promise<{ items: StockCountSummaryView[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(stockCounts)
      .where(
        and(
          query.status ? eq(stockCounts.status, query.status) : undefined,
          query.locationId
            ? eq(stockCounts.locationId, query.locationId)
            : undefined,
          scope === 'all'
            ? undefined
            : inArray(stockCounts.locationId, [...scope]),
          query.cursor ? lt(stockCounts.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(stockCounts.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const ids = page.items.map((r) => r.id);
    const counts = ids.length
      ? await this.db
          .select({
            countId: stockCountItems.countId,
            count: sql<number>`count(*)::int`,
          })
          .from(stockCountItems)
          .where(inArray(stockCountItems.countId, ids))
          .groupBy(stockCountItems.countId)
      : [];
    const countOf = new Map(counts.map((c) => [c.countId, c.count]));
    return {
      items: page.items.map((count) => ({
        count,
        itemCount: countOf.get(count.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<StockCountView> {
    const [count] = await this.db
      .select()
      .from(stockCounts)
      .where(eq(stockCounts.id, id));
    if (!count) throw new NotFoundException('Stock count not found');
    assertLocationAccess(user, count.locationId);
    return this.view(this.db, count);
  }

  async create(
    user: AuthenticatedUser,
    input: NewStockCount,
  ): Promise<StockCountView> {
    assertLocationAccess(user, input.locationId);
    await this.validate(
      input.locationId,
      input.items.map((l) => l.variantId),
    );
    const count = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(stockCounts)
        .values({
          locationId: input.locationId,
          note: input.note ?? null,
          countedAt: new Date(),
          createdBy: user.id,
        })
        .returning();
      await this.saveItems(tx, row.id, input.locationId, input.items);
      return row;
    });
    this.logger.log(`Stock count ${count.id} (SC-${count.number}) drafted`);
    return this.view(this.db, count);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    changes: StockCountChanges,
  ): Promise<StockCountView> {
    const count = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status !== 'draft') {
        throw new ConflictException(
          `Stock count is ${current.status}, only a draft can be changed`,
        );
      }
      const locationId = changes.locationId ?? current.locationId;
      const locationChanged = locationId !== current.locationId;
      if (locationChanged) assertLocationAccess(user, locationId);
      const lines: StockCountLineInput[] =
        changes.items ??
        (await loadItems(tx, id)).map((i) => ({
          variantId: i.variantId,
          countedQty: i.countedQty,
          ...(i.reason === null ? {} : { reason: i.reason }),
        }));
      await this.validate(
        locationId,
        lines.map((l) => l.variantId),
        tx,
      );
      // The expected quantities belong to a location: new lines or a new
      // location need a fresh snapshot, and with it a new `counted_at`.
      const resnapshot = changes.items !== undefined || locationChanged;
      if (resnapshot) {
        await tx.delete(stockCountItems).where(eq(stockCountItems.countId, id));
        await this.saveItems(tx, id, locationId, lines);
      }
      const [row] = await tx
        .update(stockCounts)
        .set({
          locationId,
          note: changes.note === undefined ? current.note : changes.note,
          ...(resnapshot ? { countedAt: new Date() } : {}),
        })
        .where(eq(stockCounts.id, id))
        .returning();
      return row;
    });
    this.logger.log(`Stock count ${id} changed`);
    return this.view(this.db, count);
  }

  /**
   * Posts a draft. Idempotent: a posted count is returned as it is and nothing
   * is written; a cancelled one is `409`.
   */
  async post(user: AuthenticatedUser, id: string): Promise<StockCountView> {
    const { count, posted } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') return { count: current, posted: false };
      if (current.status === 'cancelled') {
        throw new ConflictException('Stock count is cancelled');
      }
      const lines = await loadItems(tx, id);
      await this.validate(
        current.locationId,
        lines.map((l) => l.variantId),
        tx,
      );

      const moving = movingLines(lines);
      const costs = new Map<string, bigint>();
      const movementOf = new Map<string, string>();
      // An empty call would throw in the ledger: nothing differs, nothing moves.
      if (moving.length) {
        const found = await latestBatches(
          tx,
          current.locationId,
          moving.filter((l) => difference(l) > 0).map((l) => l.variantId),
        );
        const movements = await this.ledger.applyMovements(
          tx,
          { type: 'stock_count', id },
          user.id,
          moving.map((line) => {
            const diff = difference(line);
            return {
              locationId: current.locationId,
              variantId: line.variantId,
              type: 'count_adjustment' as const,
              qty: diff,
              reason: line.reason ?? undefined,
              ...(diff > 0 ? { batch: found.get(line.variantId) } : {}),
            };
          }),
        );
        for (const [i, line] of moving.entries()) {
          costs.set(line.id, shareCost(movements[i].batches));
          movementOf.set(line.id, movements[i].id);
        }
      }
      for (const line of lines) {
        await tx
          .update(stockCountItems)
          .set({
            movementId: movementOf.get(line.id) ?? null,
            cost: costs.get(line.id) ?? 0n,
          })
          .where(eq(stockCountItems.id, line.id));
      }
      const totals = costTotals(
        moving.map((l) => ({
          diff: difference(l),
          cost: costs.get(l.id) ?? 0n,
        })),
      );
      const [row] = await tx
        .update(stockCounts)
        .set({
          status: 'posted',
          postedAt: new Date(),
          postedBy: user.id,
          ...totals,
        })
        .where(eq(stockCounts.id, id))
        .returning();
      return { count: row, posted: true };
    });
    if (posted) {
      this.logger.log(`Stock count ${id} (SC-${count.number}) posted`);
    }
    return this.view(this.db, count);
  }

  /** Cancels a draft; cancelling a cancelled count is a no-op, a posted one `409`. */
  async cancel(user: AuthenticatedUser, id: string): Promise<StockCountView> {
    const { count, cancelled } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') {
        throw new ConflictException('A posted stock count cannot be cancelled');
      }
      if (current.status === 'cancelled') {
        return { count: current, cancelled: false };
      }
      const [row] = await tx
        .update(stockCounts)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(eq(stockCounts.id, id))
        .returning();
      return { count: row, cancelled: true };
    });
    if (cancelled) this.logger.log(`Stock count ${id} cancelled`);
    return this.view(this.db, count);
  }

  /** Locks the count row `FOR UPDATE`; `404` when it does not exist. */
  private async lock(tx: Transaction, id: string): Promise<StockCount> {
    const [row] = await tx
      .select()
      .from(stockCounts)
      .where(eq(stockCounts.id, id))
      .for('update');
    if (!row) throw new NotFoundException('Stock count not found');
    return row;
  }

  /**
   * What must hold at every save and again at posting; all `400`. Inside a
   * transaction pass `tx`, so the checks run on the connection that holds the
   * count lock. Soft-deleted variants are allowed: withdrawn goods still sit
   * on the shelf. Stock is not checked here: the ledger answers `409`.
   */
  private async validate(
    locationId: string,
    variantIds: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<void> {
    await this.locations.assertActive([locationId], db);
    const ids = [...new Set(variantIds)];
    const known = await this.catalog.variantSummaries(ids, db);
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length) {
      throw new BadRequestException(`Unknown variants: ${unknown.join(', ')}`);
    }
  }

  /**
   * Inserts the lines with `expected_qty` read from the current stock of the
   * location (0 without a row), without locking: the value is a snapshot, the
   * difference is applied under the lock at posting.
   */
  private async saveItems(
    tx: Transaction,
    countId: string,
    locationId: string,
    lines: readonly StockCountLineInput[],
  ): Promise<void> {
    const stocks = await tx
      .select({
        variantId: locationStocks.variantId,
        physicalQty: locationStocks.physicalQty,
      })
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.locationId, locationId),
          inArray(
            locationStocks.variantId,
            lines.map((l) => l.variantId),
          ),
        ),
      );
    const expected = new Map(stocks.map((s) => [s.variantId, s.physicalQty]));
    await tx.insert(stockCountItems).values(
      lines.map((line, position) => ({
        countId,
        position,
        variantId: line.variantId,
        expectedQty: expected.get(line.variantId) ?? 0,
        countedQty: line.countedQty,
        reason: line.reason ?? null,
      })),
    );
  }

  private async view(
    db: Database | Transaction,
    count: StockCount,
  ): Promise<StockCountView> {
    const items = await loadItems(db, count.id);
    const movementIds = items.flatMap((i) =>
      i.movementId ? [i.movementId] : [],
    );
    const [summaries, shares, created] = await Promise.all([
      this.catalog.variantSummaries(
        items.map((i) => i.variantId),
        db,
      ),
      loadShares(db, movementIds),
      loadCreatedBatches(db, movementIds),
    ]);
    return {
      count,
      items: items.map((item) => ({
        ...item,
        sku: summaries.get(item.variantId)?.sku ?? '',
        productName: summaries.get(item.variantId)?.productName ?? '',
        batches: item.movementId
          ? (shares.get(item.movementId) ?? created.get(item.movementId) ?? [])
          : [],
      })),
    };
  }
}

/**
 * The batch found pieces inherit, per variant: the latest at the location
 * (open or closed), else the latest in the network, else cost 0 received now.
 */
async function latestBatches(
  tx: Transaction,
  locationId: string,
  variantIds: readonly string[],
): Promise<Map<string, LatestBatch>> {
  const ids = [...new Set(variantIds)];
  if (!ids.length) return new Map();
  const latest = async (
    variants: readonly string[],
    atLocation: boolean,
  ): Promise<Map<string, LatestBatch>> => {
    if (!variants.length) return new Map();
    const rows = await tx
      .selectDistinctOn([stockBatches.variantId], {
        variantId: stockBatches.variantId,
        unitCost: stockBatches.unitCost,
        receivedAt: stockBatches.receivedAt,
      })
      .from(stockBatches)
      .where(
        and(
          inArray(stockBatches.variantId, [...variants]),
          atLocation ? eq(stockBatches.locationId, locationId) : undefined,
        ),
      )
      .orderBy(
        stockBatches.variantId,
        desc(stockBatches.receivedAt),
        desc(stockBatches.id),
      );
    return new Map(rows.map((r) => [r.variantId, r]));
  };
  const atLocation = await latest(ids, true);
  const inNetwork = await latest(
    ids.filter((id) => !atLocation.has(id)),
    false,
  );
  return resolveLatestBatches(ids, atLocation, inNetwork, new Date());
}

function loadItems(
  db: Database | Transaction,
  countId: string,
): Promise<StockCountItem[]> {
  return db
    .select()
    .from(stockCountItems)
    .where(eq(stockCountItems.countId, countId))
    .orderBy(stockCountItems.position);
}
