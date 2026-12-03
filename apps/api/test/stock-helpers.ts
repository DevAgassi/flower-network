import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import type { Database } from '../src/database/database.module.js';
import {
  locationStocks,
  stockBatchConsumptions,
  stockBatches,
  stockMovements,
  stockReservations,
} from '../src/inventory/inventory.schema.js';
import type { StockLedger } from '../src/inventory/stock-ledger.service.js';

/**
 * Puts pieces on a shelf through the ledger (a receipt with a batch), so that
 * a later sale finds batches to take from.
 */
export function receiveStock(
  db: Database,
  ledger: StockLedger,
  locationId: string,
  variantId: string,
  qty: number,
  unitCost = 100n,
) {
  return db.transaction((tx) =>
    ledger.applyMovements(
      tx,
      { type: 'goods_receipt', id: randomUUID() },
      null,
      [
        {
          locationId,
          variantId,
          type: 'receipt',
          qty,
          batch: { unitCost },
        },
      ],
    ),
  );
}

/** Deletes reservations, ledger rows, batches and stock rows of the locations. */
export async function purgeStock(
  db: Database,
  locationIds: readonly string[],
): Promise<void> {
  if (!locationIds.length) return;
  const ids = [...locationIds];
  await db
    .delete(stockReservations)
    .where(inArray(stockReservations.locationId, ids));
  const movementIds = (
    await db
      .select({ id: stockMovements.id })
      .from(stockMovements)
      .where(inArray(stockMovements.locationId, ids))
  ).map((m) => m.id);
  if (movementIds.length) {
    await db
      .delete(stockBatchConsumptions)
      .where(inArray(stockBatchConsumptions.movementId, movementIds));
  }
  await db.delete(stockBatches).where(inArray(stockBatches.locationId, ids));
  await db
    .delete(stockMovements)
    .where(inArray(stockMovements.locationId, ids));
  await db
    .delete(locationStocks)
    .where(inArray(locationStocks.locationId, ids));
}
