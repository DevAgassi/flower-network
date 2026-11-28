import { Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import {
  type LocationStock,
  locationStocks,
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

/**
 * The only writer of physical stock (init.md §2.5, §8.3). Document services
 * (receipts, transfers, counts, sales…) call it inside their own transaction;
 * the stock rows, the ledger and the document commit or roll back together.
 */
@Injectable()
export class StockLedger {
  /**
   * Applies all lines of one document: locks the affected `location_stocks`
   * rows in `lockOrder`, checks that no quantity drops below zero (`409`
   * otherwise) and writes one `stock_movements` row per line.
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
  ): Promise<StockMovement[]> {
    assertValidLines(source, lines);
    const rows = await this.lockStocks(tx, lines);
    const current = new Map(rows.map((r) => [stockKey(r), r.physicalQty]));
    const { movements, balances } = planMovements(current, lines);

    for (const row of rows) {
      const after = balances.get(stockKey(row));
      if (after === undefined || after === row.physicalQty) continue;
      await tx
        .update(locationStocks)
        .set({ physicalQty: after })
        .where(eq(locationStocks.id, row.id));
    }

    return tx
      .insert(stockMovements)
      .values(
        movements.map((m) => ({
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
    const pairs = sql.join(
      ordered.map((k) => sql`(${k.locationId}::uuid, ${k.variantId}::uuid)`),
      sql`, `,
    );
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
