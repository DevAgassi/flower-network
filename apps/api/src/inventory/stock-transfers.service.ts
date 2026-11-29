import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import {
  assertLocationAccess,
  canAccessLocation,
} from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import type { BatchShare } from './batch-plan.js';
import { loadShares } from './batch-shares.js';
import {
  type StockTransfer,
  type StockTransferItem,
  stockTransferItems,
  stockTransfers,
  type StockTransferStatus,
} from './inventory.schema.js';
import { StockLedger } from './stock-ledger.service.js';
import { planReceive } from './transfer-lines.js';

export interface TransferLineInput {
  variantId: string;
  qty: number;
}

export interface NewStockTransfer {
  fromLocationId: string;
  toLocationId: string;
  note?: string;
  items: TransferLineInput[];
}

export interface StockTransferChanges {
  fromLocationId?: string;
  toLocationId?: string;
  note?: string | null;
  items?: TransferLineInput[];
}

export interface StockTransferItemView extends StockTransferItem {
  sku: string;
  productName: string;
  /** Null until received. */
  qtyLost: number | null;
  /** Shipped shares; empty in a draft. */
  batches: BatchShare[];
}

export interface StockTransferView {
  transfer: StockTransfer;
  items: StockTransferItemView[];
}

export interface StockTransferSummaryView {
  transfer: StockTransfer;
  itemCount: number;
}

/**
 * Stock transfers: a draft is edited, shipped once (`transfer_out` at the
 * sender, FIFO), received once (`transfer_in` mirroring the shipped shares and
 * `transfer_loss` for a shortfall at the receiver) and, after a loss, closed
 * by a reviewer. Every change takes the transfer row lock, so edits,
 * shipping, receiving and cancelling never interleave.
 */
@Injectable()
export class StockTransfersService {
  private readonly logger = new Logger(StockTransfersService.name);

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
      status?: StockTransferStatus;
      locationId?: string;
    },
  ): Promise<{ items: StockTransferSummaryView[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(stockTransfers)
      .where(
        and(
          query.status ? eq(stockTransfers.status, query.status) : undefined,
          query.locationId
            ? or(
                eq(stockTransfers.fromLocationId, query.locationId),
                eq(stockTransfers.toLocationId, query.locationId),
              )
            : undefined,
          scope === 'all'
            ? undefined
            : or(
                inArray(stockTransfers.fromLocationId, [...scope]),
                inArray(stockTransfers.toLocationId, [...scope]),
              ),
          query.cursor ? lt(stockTransfers.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(stockTransfers.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const ids = page.items.map((r) => r.id);
    const counts = ids.length
      ? await this.db
          .select({
            transferId: stockTransferItems.transferId,
            count: sql<number>`count(*)::int`,
          })
          .from(stockTransferItems)
          .where(inArray(stockTransferItems.transferId, ids))
          .groupBy(stockTransferItems.transferId)
      : [];
    const countOf = new Map(counts.map((c) => [c.transferId, c.count]));
    return {
      items: page.items.map((transfer) => ({
        transfer,
        itemCount: countOf.get(transfer.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<StockTransferView> {
    const [transfer] = await this.db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, id));
    if (!transfer) throw new NotFoundException('Transfer not found');
    assertSeesTransfer(user, transfer);
    return this.view(this.db, transfer);
  }

  async create(
    user: AuthenticatedUser,
    input: NewStockTransfer,
  ): Promise<StockTransferView> {
    assertLocationAccess(user, input.fromLocationId);
    await this.validate({
      fromLocationId: input.fromLocationId,
      toLocationId: input.toLocationId,
      lines: input.items,
    });
    const transfer = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(stockTransfers)
        .values({
          fromLocationId: input.fromLocationId,
          toLocationId: input.toLocationId,
          note: input.note ?? null,
          createdBy: user.id,
        })
        .returning();
      await insertItems(tx, row.id, input.items);
      return row;
    });
    this.logger.log(`Transfer ${transfer.id} (TR-${transfer.number}) drafted`);
    return this.view(this.db, transfer);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    changes: StockTransferChanges,
  ): Promise<StockTransferView> {
    const transfer = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.fromLocationId);
      if (current.status !== 'draft') {
        throw new ConflictException(
          `Transfer is ${current.status}, only a draft can be changed`,
        );
      }
      const next = {
        fromLocationId: changes.fromLocationId ?? current.fromLocationId,
        toLocationId: changes.toLocationId ?? current.toLocationId,
        note: changes.note === undefined ? current.note : changes.note,
      };
      if (next.fromLocationId !== current.fromLocationId) {
        assertLocationAccess(user, next.fromLocationId);
      }
      const lines = changes.items ?? (await loadItems(tx, id));
      await this.validate({ ...next, lines }, tx);
      if (changes.items) {
        await tx
          .delete(stockTransferItems)
          .where(eq(stockTransferItems.transferId, id));
        await insertItems(tx, id, changes.items);
      }
      const [row] = await tx
        .update(stockTransfers)
        .set(next)
        .where(eq(stockTransfers.id, id))
        .returning();
      return row;
    });
    this.logger.log(`Transfer ${id} changed`);
    return this.view(this.db, transfer);
  }

  /**
   * Ships a draft: the pieces leave the sender FIFO and are in transit.
   * Idempotent: a shipped (or later) transfer is returned as it is and
   * nothing is written; a cancelled one is `409`.
   */
  async ship(user: AuthenticatedUser, id: string): Promise<StockTransferView> {
    const { transfer, shipped } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.fromLocationId);
      if (current.status === 'cancelled') {
        throw new ConflictException('Transfer is cancelled');
      }
      if (current.status !== 'draft') {
        return { transfer: current, shipped: false };
      }
      const items = await loadItems(tx, id);
      await this.validate(
        {
          fromLocationId: current.fromLocationId,
          toLocationId: current.toLocationId,
          lines: items,
        },
        tx,
      );
      const movements = await this.ledger.applyMovements(
        tx,
        { type: 'stock_transfer', id },
        user.id,
        items.map((item) => ({
          locationId: current.fromLocationId,
          variantId: item.variantId,
          type: 'transfer_out' as const,
          qty: -item.qtySent,
        })),
      );
      for (const [i, item] of items.entries()) {
        await tx
          .update(stockTransferItems)
          .set({ outMovementId: movements[i].id })
          .where(eq(stockTransferItems.id, item.id));
      }
      const [row] = await tx
        .update(stockTransfers)
        .set({
          status: 'shipped',
          shippedAt: new Date(),
          shippedBy: user.id,
        })
        .where(eq(stockTransfers.id, id))
        .returning();
      return { transfer: row, shipped: true };
    });
    if (shipped) {
      this.logger.log(`Transfer ${id} (TR-${transfer.number}) shipped`);
    }
    return this.view(this.db, transfer);
  }

  /**
   * Receives a shipped transfer with the counted quantities. Idempotent: a
   * received or closed transfer is returned as it is (the body is ignored).
   * A complete receipt closes the transfer; a shortfall leaves it `received`
   * for review. Receiving into an archived location is allowed.
   */
  async receive(
    user: AuthenticatedUser,
    id: string,
    body: { items: { variantId: string; qtyReceived: number }[] },
  ): Promise<StockTransferView> {
    const { transfer, received, lost } = await this.db.transaction(
      async (tx) => {
        const current = await this.lock(tx, id);
        assertLocationAccess(user, current.toLocationId);
        if (current.status === 'received' || current.status === 'closed') {
          return { transfer: current, received: false, lost: false };
        }
        if (current.status === 'draft') {
          throw new ConflictException('Transfer is not shipped');
        }
        if (current.status === 'cancelled') {
          throw new ConflictException('Transfer is cancelled');
        }
        const items = await loadItems(tx, id);
        const counted = assertCounts(items, body.items);
        const shares = await loadShares(
          tx,
          items.flatMap((i) => (i.outMovementId ? [i.outMovementId] : [])),
        );
        const plan = planReceive(
          current.toLocationId,
          items.map((item) => ({
            variantId: item.variantId,
            qtyReceived: counted.get(item.variantId) ?? 0,
            shares: item.outMovementId
              ? (shares.get(item.outMovementId) ?? [])
              : [],
          })),
        );
        await this.ledger.applyMovements(
          tx,
          { type: 'stock_transfer', id },
          user.id,
          plan.lines,
        );
        let total = 0n;
        for (const [i, item] of items.entries()) {
          const { lossCost } = plan.losses[i];
          total += lossCost;
          await tx
            .update(stockTransferItems)
            .set({
              qtyReceived: counted.get(item.variantId) ?? 0,
              lossCost,
            })
            .where(eq(stockTransferItems.id, item.id));
        }
        const anyLost = plan.losses.some((l) => l.qtyLost > 0);
        const now = new Date();
        const [row] = await tx
          .update(stockTransfers)
          .set({
            status: anyLost ? 'received' : 'closed',
            lossCost: total,
            receivedAt: now,
            receivedBy: user.id,
            ...(anyLost ? {} : { closedAt: now, closedBy: user.id }),
          })
          .where(eq(stockTransfers.id, id))
          .returning();
        return { transfer: row, received: true, lost: anyLost };
      },
    );
    if (received) {
      this.logger.log(
        `Transfer ${id} (TR-${transfer.number}) received${lost ? ' with a loss' : ''}`,
      );
    }
    return this.view(this.db, transfer);
  }

  /**
   * Closes a received transfer after the loss was reviewed. Idempotent;
   * only `received` can be closed.
   */
  async close(
    user: AuthenticatedUser,
    id: string,
    body: { note?: string },
  ): Promise<StockTransferView> {
    const { transfer, closed } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertSeesTransfer(user, current);
      if (current.status === 'closed') {
        return { transfer: current, closed: false };
      }
      if (current.status !== 'received') {
        throw new ConflictException(
          `Transfer is ${current.status}, only a received one can be closed`,
        );
      }
      const [row] = await tx
        .update(stockTransfers)
        .set({
          status: 'closed',
          closedAt: new Date(),
          closedBy: user.id,
          closeNote: body.note ?? null,
        })
        .where(eq(stockTransfers.id, id))
        .returning();
      return { transfer: row, closed: true };
    });
    if (closed) {
      this.logger.log(`Transfer ${id} (TR-${transfer.number}) closed`);
    }
    return this.view(this.db, transfer);
  }

  /** Cancels a draft; cancelling a cancelled transfer is a no-op, any other status `409`. */
  async cancel(
    user: AuthenticatedUser,
    id: string,
  ): Promise<StockTransferView> {
    const { transfer, cancelled } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.fromLocationId);
      if (current.status === 'cancelled') {
        return { transfer: current, cancelled: false };
      }
      if (current.status !== 'draft') {
        throw new ConflictException('A shipped transfer cannot be cancelled');
      }
      const [row] = await tx
        .update(stockTransfers)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(eq(stockTransfers.id, id))
        .returning();
      return { transfer: row, cancelled: true };
    });
    if (cancelled) {
      this.logger.log(`Transfer ${id} (TR-${transfer.number}) cancelled`);
    }
    return this.view(this.db, transfer);
  }

  /** Locks the transfer row `FOR UPDATE`; `404` when it does not exist. */
  private async lock(tx: Transaction, id: string): Promise<StockTransfer> {
    const [row] = await tx
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, id))
      .for('update');
    if (!row) throw new NotFoundException('Transfer not found');
    return row;
  }

  /**
   * What must hold at every save and again at shipping; all `400`. Inside a
   * transaction pass `tx`, so the checks run on the connection that holds the
   * transfer lock instead of taking a second one from the pool. Stock is not
   * checked here: the ledger answers `409` at shipping.
   */
  private async validate(
    input: {
      fromLocationId: string;
      toLocationId: string;
      lines: readonly { variantId: string }[];
    },
    db: Database | Transaction = this.db,
  ): Promise<void> {
    if (input.fromLocationId === input.toLocationId) {
      throw new BadRequestException(
        'The sender and the receiver must be different locations',
      );
    }
    await this.locations.assertActive(
      [input.fromLocationId, input.toLocationId],
      db,
    );
    // Soft-deleted variants are allowed: withdrawn goods can still be moved.
    const variantIds = [...new Set(input.lines.map((l) => l.variantId))];
    const known = await this.catalog.variantSummaries(variantIds, db);
    const unknown = variantIds.filter((id) => !known.has(id));
    if (unknown.length) {
      throw new BadRequestException(`Unknown variants: ${unknown.join(', ')}`);
    }
  }

  private async view(
    db: Database | Transaction,
    transfer: StockTransfer,
  ): Promise<StockTransferView> {
    const items = await loadItems(db, transfer.id);
    const movementIds = items.flatMap((i) =>
      i.outMovementId ? [i.outMovementId] : [],
    );
    const [summaries, shares] = await Promise.all([
      this.catalog.variantSummaries(
        items.map((i) => i.variantId),
        db,
      ),
      loadShares(db, movementIds),
    ]);
    return {
      transfer,
      items: items.map((item) => ({
        ...item,
        sku: summaries.get(item.variantId)?.sku ?? '',
        productName: summaries.get(item.variantId)?.productName ?? '',
        qtyLost:
          item.qtyReceived === null ? null : item.qtySent - item.qtyReceived,
        batches: item.outMovementId
          ? (shares.get(item.outMovementId) ?? [])
          : [],
      })),
    };
  }
}

/** A user sees a transfer when they work at its sender or its receiver: `403` otherwise. */
function assertSeesTransfer(
  user: AuthenticatedUser,
  transfer: StockTransfer,
): void {
  if (
    !canAccessLocation(user, transfer.fromLocationId) &&
    !canAccessLocation(user, transfer.toLocationId)
  ) {
    throw new ForbiddenException('No access to this transfer');
  }
}

/**
 * The counted quantities must cover every line exactly once, none above what
 * was sent: `400` naming what is wrong. Returns the quantity per variant.
 */
function assertCounts(
  items: readonly StockTransferItem[],
  counts: readonly { variantId: string; qtyReceived: number }[],
): Map<string, number> {
  // Stored ids are lowercase; a client may send uppercase UUIDs.
  const counted = new Map(
    counts.map((c) => [c.variantId.toLowerCase(), c.qtyReceived]),
  );
  const lineIds = new Set(items.map((i) => i.variantId));
  const missing = items
    .map((i) => i.variantId)
    .filter((variantId) => !counted.has(variantId));
  const unknown = [...counted.keys()].filter((id) => !lineIds.has(id));
  if (missing.length || unknown.length) {
    const parts = [
      missing.length ? `Missing variants: ${missing.join(', ')}` : '',
      unknown.length
        ? `Variants not in the transfer: ${unknown.join(', ')}`
        : '',
    ].filter(Boolean);
    throw new BadRequestException(parts.join('. '));
  }
  const over = items
    .filter((i) => (counted.get(i.variantId) ?? 0) > i.qtySent)
    .map((i) => i.variantId);
  if (over.length) {
    throw new BadRequestException(
      `Received more than sent for variants: ${over.join(', ')}`,
    );
  }
  return counted;
}

function loadItems(
  db: Database | Transaction,
  transferId: string,
): Promise<StockTransferItem[]> {
  return db
    .select()
    .from(stockTransferItems)
    .where(eq(stockTransferItems.transferId, transferId))
    .orderBy(stockTransferItems.position);
}

async function insertItems(
  tx: Transaction,
  transferId: string,
  lines: readonly TransferLineInput[],
): Promise<void> {
  await tx.insert(stockTransferItems).values(
    lines.map((line, position) => ({
      transferId,
      position,
      variantId: line.variantId,
      qtySent: line.qty,
    })),
  );
}
