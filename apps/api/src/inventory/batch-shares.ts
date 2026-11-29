import { eq, inArray } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.module.js';
import type { BatchShare } from './batch-plan.js';
import { stockBatchConsumptions, stockBatches } from './inventory.schema.js';

/** Consumed batch shares per movement, oldest batch first. */
export async function loadShares(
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

/**
 * The batch each adding movement created, as a one-element share list with
 * the received quantity. Movements that created no batch are absent.
 */
export async function loadCreatedBatches(
  db: Database | Transaction,
  movementIds: readonly string[],
): Promise<Map<string, BatchShare[]>> {
  if (!movementIds.length) return new Map();
  const rows = await db
    .select({
      movementId: stockBatches.movementId,
      batchId: stockBatches.id,
      qty: stockBatches.qtyReceived,
      receivedAt: stockBatches.receivedAt,
      unitCost: stockBatches.unitCost,
    })
    .from(stockBatches)
    .where(inArray(stockBatches.movementId, [...movementIds]));
  return new Map(rows.map(({ movementId, ...share }) => [movementId, [share]]));
}
