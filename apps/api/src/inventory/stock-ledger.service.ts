import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Transaction } from '../database/database.module.js';
import { type BatchShare, planBatches } from './batch-plan.js';
import {
  type LocationStock,
  locationStocks,
  stockBatchConsumptions,
  stockBatches,
  type StockMovement,
  stockMovements,
} from './inventory.schema.js';
import {
  assertValidLines,
  lockOrder,
  planMovements,
  type StockKey,
  stockKey,
  type StockMovementLine,
  type StockSource,
} from './stock-plan.js';

/** An inserted movement with the batch it created or the batches it took from. */
export interface AppliedMovement extends StockMovement {
  batches: BatchShare[];
}

/**
 * The only writer of physical stock (docs/architecture.md, stock ledger; CLAUDE.md). Document services
 * (receipts, transfers, counts, sales…) call it inside their own transaction;
 * the stock rows, the ledger and the document commit or roll back together.
 */
@Injectable()
export class StockLedger {
  /**
   * Applies all lines of one document: locks the affected `location_stocks`
   * rows in `lockOrder`, checks that no quantity drops below zero (`409`
   * otherwise) and writes one `stock_movements` row per line. A line adding
   * stock creates a batch (`line.batch` gives its cost); a line removing
   * stock takes pieces from the oldest open batches of its key (FIFO), or
   * only from the batch named by `line.batchId` (`409 insufficient_batch_stock`
   * when it holds too few), or from the batch an earlier line of the same
   * call created (`line.fromLine`), and records a consumption per batch. Callers pass
   * pinned lines before FIFO lines of the same key, or a FIFO line may eat
   * the chosen batch. Batches are guarded by the same
   * `location_stocks` locks, so they take none of their own.
   *
   * Call it once per transaction with every line of the document: a second
   * call in the same transaction would lock rows out of the global order.
   *
   * The caller checks its own ids first (active location, sellable variant —
   * whatever its document requires): an unknown id fails here on a foreign
   * key (a bug, `500`), a soft-deleted variant is accepted, since returns and
   * counts of withdrawn goods are legitimate.
   */
  async applyMovements(
    tx: Transaction,
    source: StockSource,
    userId: string | null,
    lines: readonly StockMovementLine[],
  ): Promise<AppliedMovement[]> {
    assertValidLines(source, lines);
    const rows = await this.lockStocks(tx, lines);
    const current = new Map(rows.map((r) => [stockKey(r), r.physicalQty]));
    const { movements, balances } = planMovements(current, lines);
    const open = await tx
      .select({
        id: stockBatches.id,
        locationId: stockBatches.locationId,
        variantId: stockBatches.variantId,
        receivedAt: stockBatches.receivedAt,
        qtyRemaining: stockBatches.qtyRemaining,
        unitCost: stockBatches.unitCost,
      })
      .from(stockBatches)
      .where(
        and(
          sql`(${stockBatches.locationId}, ${stockBatches.variantId}) in (${keyPairs(rows)})`,
          gt(stockBatches.qtyRemaining, 0),
        ),
      );
    const batches = planBatches(current, open, lines, new Date(), uuidv7);

    for (const row of rows) {
      const after = balances.get(stockKey(row));
      if (after === undefined || after === row.physicalQty) continue;
      await tx
        .update(locationStocks)
        .set({ physicalQty: after })
        .where(eq(locationStocks.id, row.id));
    }

    // Ids are made here, in line order, so batches and consumptions can
    // point at their movement in the same round trip.
    const movementIds = movements.map(() => uuidv7());
    const inserted = await tx
      .insert(stockMovements)
      .values(
        movements.map((m, i) => ({
          id: movementIds[i],
          locationId: m.locationId,
          variantId: m.variantId,
          type: m.type,
          qty: m.qty,
          qtyAfter: m.qtyAfter,
          sourceType: source.type,
          sourceId: source.id,
          reason: m.reason ?? null,
          userId,
        })),
      )
      .returning();

    if (batches.created.length) {
      await tx.insert(stockBatches).values(
        batches.created.map((b) => ({
          id: b.id,
          locationId: b.locationId,
          variantId: b.variantId,
          movementId: movementIds[b.lineIndex],
          receivedAt: b.receivedAt,
          qtyReceived: b.qtyReceived,
          qtyRemaining: b.qtyRemaining,
          unitCost: b.unitCost,
        })),
      );
    }
    for (const [id, qtyRemaining] of batches.remaining) {
      await tx
        .update(stockBatches)
        .set({ qtyRemaining })
        .where(eq(stockBatches.id, id));
    }
    if (batches.consumed.length) {
      await tx.insert(stockBatchConsumptions).values(
        batches.consumed.map((c) => ({
          movementId: movementIds[c.lineIndex],
          batchId: c.batchId,
          qty: c.qty,
        })),
      );
    }

    const byId = new Map(inserted.map((m) => [m.id, m]));
    return movementIds.map((id, i) => {
      const movement = byId.get(id);
      if (!movement) throw new Error('Inserted movement not returned');
      return { ...movement, batches: batches.shares[i] };
    });
  }

  /**
   * Creates missing `location_stocks` rows and locks all of them `FOR UPDATE`
   * in `lockOrder`. Every writer of `location_stocks` (movements here,
   * reservations in ORD-03) takes its locks through this method, as the first
   * and only lock on `location_stocks` in its transaction, with all its keys
   * at once; locking more rows later in the same transaction breaks the order
   * and can deadlock.
   */
  async lockStocks(
    tx: Transaction,
    keys: readonly StockKey[],
  ): Promise<LocationStock[]> {
    const ordered = lockOrder(keys);
    // New rows are locked by their insert; existing ones are left untouched
    // here and locked below. Inserting in the same order keeps it deadlock-free.
    await tx
      .insert(locationStocks)
      .values(ordered)
      .onConflictDoNothing({
        target: [locationStocks.locationId, locationStocks.variantId],
      });
    const pairs = keyPairs(ordered);
    const rows = await tx
      .select()
      .from(locationStocks)
      .where(
        sql`(${locationStocks.locationId}, ${locationStocks.variantId}) in (${pairs})`,
      )
      .orderBy(asc(locationStocks.locationId), asc(locationStocks.variantId))
      .for('update');
    if (rows.length !== ordered.length) {
      // Only possible if a row vanished between insert and select: rows are
      // never deleted, so this is a bug.
      throw new Error('location_stocks rows missing after upsert');
    }
    return rows;
  }
}

/** `(location_id, variant_id)` tuples for an `in (…)` filter. */
function keyPairs(keys: readonly StockKey[]) {
  return sql.join(
    keys.map((k) => sql`(${k.locationId}::uuid, ${k.variantId}::uuid)`),
    sql`, `,
  );
}
