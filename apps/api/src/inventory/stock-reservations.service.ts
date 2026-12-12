import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { CatalogService } from '../catalog/catalog.service.js';
import type { Database, Transaction } from '../database/database.module.js';
import { loadShares } from './batch-shares.js';
import { buildSaleBasis, type SaleComponent } from './sale-basis.js';
import {
  findShortages,
  planReservation,
  type ReservationLine,
} from './reservation-plan.js';
import {
  locationStocks,
  stockMovements,
  type StockReservation,
  stockReservations,
} from './inventory.schema.js';
import { StockLedger } from './stock-ledger.service.js';
import {
  InsufficientStockException,
  type StockKey,
  type StockSource,
  stockKey,
} from './stock-plan.js';
import { shareCost } from './write-off-lines.js';

/**
 * The only writer of `stock_reservations` and `location_stocks.reserved_qty`
 * (ORD-03). A reservation keeps pieces on the shelf but out of sale. Callers
 * run it inside their own transaction: placing an order reserves, cancelling
 * or expiring releases, handing the goods over consumes (the sale movement).
 * Every method takes its `location_stocks` locks through
 * `StockLedger.lockStocks`, once per transaction with all keys at once.
 */
@Injectable()
export class StockReservations {
  constructor(
    private readonly ledger: StockLedger,
    private readonly catalog: CatalogService,
  ) {}

  /**
   * Reserves the lines at one location: `made_to_order` kits hold their
   * components, a custom bouquet line its explicit components. `409 insufficient_stock` (the ledger's body) when
   * `physical - reserved` is short for any key; nothing is written then.
   * Returns the inserted rows, one per (line, stock variant).
   */
  async reserve(
    tx: Transaction,
    source: StockSource,
    locationId: string,
    lines: readonly ReservationLine[],
  ): Promise<StockReservation[]> {
    if (!lines.length) return [];
    const recipes = await this.catalog.kitRecipes(
      lines.flatMap((l) => ('variantId' in l ? [l.variantId] : [])),
      tx,
    );
    const { reservations, demand } = planReservation(
      locationId,
      lines,
      recipes,
    );
    const rows = await this.ledger.lockStocks(tx, [...demand.values()]);
    const short = findShortages(demand, rows);
    if (short.length) throw new InsufficientStockException(short);
    for (const d of demand.values()) {
      await tx
        .update(locationStocks)
        .set({
          reservedQty: sql`${locationStocks.reservedQty} + ${d.requested}`,
        })
        .where(
          and(
            eq(locationStocks.locationId, d.locationId),
            eq(locationStocks.variantId, d.variantId),
          ),
        );
    }
    return tx
      .insert(stockReservations)
      .values(
        reservations.map((r) => ({
          id: uuidv7(),
          locationId,
          variantId: r.variantId,
          qty: r.qty,
          sourceType: source.type,
          sourceId: source.id,
          sourceLineId: r.lineId,
        })),
      )
      .returning();
  }

  /** Gives the source's active reservations back; no active rows is a no-op. */
  async release(tx: Transaction, source: StockSource): Promise<void> {
    const rows = await this.active(tx, source);
    if (!rows.length) return;
    await this.ledger.lockStocks(tx, rows);
    await this.decrement(tx, rows);
    await this.close(tx, source, 'released');
  }

  /**
   * Turns the source's active reservations into sale movements (FIFO
   * batches; `409` when physical stock is short), lowers `reserved_qty` and
   * closes the rows. Returns the FIFO cost per `source_line_id`; empty when
   * nothing was reserved.
   */
  async consume(
    tx: Transaction,
    source: StockSource,
    userId: string | null,
    type: 'sale_online' | 'sale_pos',
  ): Promise<Map<string, bigint>> {
    const costs = new Map<string, bigint>();
    const rows = await this.active(tx, source);
    if (!rows.length) return costs;
    // applyMovements locks the rows; they stay locked for the updates below.
    const movements = await this.ledger.applyMovements(
      tx,
      source,
      userId,
      rows.map((r) => ({
        locationId: r.locationId,
        variantId: r.variantId,
        type,
        qty: -r.qty,
      })),
    );
    for (const [i, row] of rows.entries()) {
      costs.set(
        row.sourceLineId,
        (costs.get(row.sourceLineId) ?? 0n) + shareCost(movements[i]!.batches),
      );
    }
    await this.decrement(tx, rows);
    await this.close(tx, source, 'consumed');
    return costs;
  }

  /**
   * What each line of a sold source took from the shelf, with the cost basis
   * a return books it at (ORD-04): the consumed reservations give the
   * variants per line, the source's sale movements their average unit cost
   * and earliest batch date. Lines that consumed nothing are absent.
   */
  async saleBasis(
    db: Database | Transaction,
    source: StockSource,
  ): Promise<Map<string, SaleComponent[]>> {
    const reservations = await db
      .select({
        sourceLineId: stockReservations.sourceLineId,
        variantId: stockReservations.variantId,
        qty: stockReservations.qty,
      })
      .from(stockReservations)
      .where(
        and(
          eq(stockReservations.sourceType, source.type),
          eq(stockReservations.sourceId, source.id),
          eq(stockReservations.state, 'consumed'),
        ),
      )
      .orderBy(asc(stockReservations.id));
    if (!reservations.length) return new Map();
    const movements = await db
      .select({ id: stockMovements.id, variantId: stockMovements.variantId })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.sourceType, source.type),
          eq(stockMovements.sourceId, source.id),
          inArray(stockMovements.type, ['sale_online', 'sale_pos']),
        ),
      );
    const shares = await loadShares(
      db,
      movements.map((m) => m.id),
    );
    return buildSaleBasis(
      reservations,
      movements.map((m) => ({
        variantId: m.variantId,
        shares: shares.get(m.id) ?? [],
      })),
    );
  }

  private active(tx: Transaction, source: StockSource) {
    return tx
      .select()
      .from(stockReservations)
      .where(
        and(
          eq(stockReservations.sourceType, source.type),
          eq(stockReservations.sourceId, source.id),
          eq(stockReservations.state, 'active'),
        ),
      )
      .orderBy(asc(stockReservations.id));
  }

  /** `reserved_qty -= qty` per key; the rows are already locked. */
  private async decrement(
    tx: Transaction,
    rows: readonly (StockKey & { qty: number })[],
  ): Promise<void> {
    const sums = new Map<string, StockKey & { qty: number }>();
    for (const r of rows) {
      const key = stockKey(r);
      const entry = sums.get(key) ?? {
        locationId: r.locationId,
        variantId: r.variantId,
        qty: 0,
      };
      entry.qty += r.qty;
      sums.set(key, entry);
    }
    for (const s of sums.values()) {
      await tx
        .update(locationStocks)
        .set({ reservedQty: sql`${locationStocks.reservedQty} - ${s.qty}` })
        .where(
          and(
            eq(locationStocks.locationId, s.locationId),
            eq(locationStocks.variantId, s.variantId),
          ),
        );
    }
  }

  private async close(
    tx: Transaction,
    source: StockSource,
    state: 'released' | 'consumed',
  ): Promise<void> {
    await tx
      .update(stockReservations)
      .set({ state, closedAt: new Date() })
      .where(
        and(
          eq(stockReservations.sourceType, source.type),
          eq(stockReservations.sourceId, source.id),
          eq(stockReservations.state, 'active'),
        ),
      );
  }
}
