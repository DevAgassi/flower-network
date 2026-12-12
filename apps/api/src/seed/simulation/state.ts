import { and, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import {
  locationStocks,
  stockBatches,
} from '../../inventory/inventory.schema.js';
import type { OpenBatch } from './plan.js';

/**
 * The simulation reads its state from the database and nowhere else (a dev
 * tool: reads go straight to the inventory tables, writes never do), so it
 * cannot plan a quantity the ledger would refuse.
 */

/** Location -> variant -> physical quantity, for rows with stock. */
export async function readStocks(
  db: Database,
  locationIds: readonly string[],
): Promise<Map<string, Map<string, number>>> {
  const byLocation = new Map<string, Map<string, number>>(
    locationIds.map((id) => [id, new Map()]),
  );
  const rows = await db
    .select({
      locationId: locationStocks.locationId,
      variantId: locationStocks.variantId,
      physicalQty: locationStocks.physicalQty,
    })
    .from(locationStocks)
    .where(
      and(
        inArray(locationStocks.locationId, [...locationIds]),
        gt(locationStocks.physicalQty, 0),
      ),
    );
  for (const row of rows) {
    byLocation.get(row.locationId)?.set(row.variantId, row.physicalQty);
  }
  return byLocation;
}

/**
 * Variant -> available quantity (`physical - reserved`) of one location, rows
 * with something available. Online orders reserve stock from 11:00 on:
 * assemblies and counter sales plan from this, or they would take pieces a
 * later handover or dispatch needs (`409 insufficient_stock`). A key can be
 * reserved beyond its physical stock (a write-off of reserved pieces), hence
 * only positive differences count.
 */
export async function readLocationAvailable(
  db: Database,
  locationId: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      variantId: locationStocks.variantId,
      available: sql<number>`${locationStocks.physicalQty} - ${locationStocks.reservedQty}`,
    })
    .from(locationStocks)
    .where(
      and(
        eq(locationStocks.locationId, locationId),
        gt(
          sql`${locationStocks.physicalQty} - ${locationStocks.reservedQty}`,
          0,
        ),
      ),
    );
  return new Map(rows.map((r) => [r.variantId, r.available]));
}

/** Variant -> physical quantity of one location (rows with stock). */
export async function readLocationStock(
  db: Database,
  locationId: string,
): Promise<Map<string, number>> {
  return (await readStocks(db, [locationId])).get(locationId) ?? new Map();
}

/** Open batches of a location received at or before `cutoff` (old enough to wilt). */
export async function readOpenBatches(
  db: Database,
  locationId: string,
  cutoff: Date,
): Promise<OpenBatch[]> {
  return db
    .select({
      id: stockBatches.id,
      variantId: stockBatches.variantId,
      receivedAt: stockBatches.receivedAt,
      qtyRemaining: stockBatches.qtyRemaining,
    })
    .from(stockBatches)
    .where(
      and(
        eq(stockBatches.locationId, locationId),
        gt(stockBatches.qtyRemaining, 0),
        lte(stockBatches.receivedAt, cutoff),
      ),
    );
}
