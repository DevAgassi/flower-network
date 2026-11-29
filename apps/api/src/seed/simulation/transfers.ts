import {
  closeStockTransferRequestSchema,
  createStockTransferRequestSchema,
  receiveStockTransferRequestSchema,
} from '../../inventory/stock-transfers.contract.js';
import { backdateStep } from '../backdate.js';
import { localTime, spread } from './clock.js';
import { chunk, type DayInfo, type SimContext } from './context.js';
import { planLosses, planTransfers, type TransferLine } from './plan.js';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const LOSS_PROBABILITY = 0.1;
const CANCELLED_SHARE = 0.02;
const DRAFT_SHARE = 0.03;
const LOOSE_ENDS_DAYS = 3;
/** A transfer with a loss stays `received` (waiting for review) this long. */
const REVIEW_DAYS = 7;
/** Share of the last day's transfers still on the road. */
const IN_TRANSIT_SHARE = 0.5;

interface ShippedTransfer {
  id: string;
  storeId: string;
  lines: TransferLine[];
  shippedAt: Date;
}

/**
 * Transfers warehouse -> stores, Monday to Saturday: created and shipped by
 * the admin 09:00-11:00 network local time, received by a florist of the store one to
 * three hours later. Ten percent arrive short; those wait for the admin to
 * close them the next morning, except in the last week. On the last day half
 * of the shipments are still in transit. All ships go first, then all
 * receives in time order, so the ledger stays chronological.
 */
export async function runTransfers(
  ctx: SimContext,
  day: DayInfo,
  stocks: ReadonlyMap<string, ReadonlyMap<string, number>>,
): Promise<void> {
  if (day.weekday > 6) return;
  const random = ctx.random.fork(`day${day.index}:transfers`);
  const { db, master, services } = ctx;

  const documents: {
    storeId: string;
    lines: TransferLine[];
    warehouseId: string;
  }[] = [];
  for (const warehouse of master.warehouses) {
    const stores = master.stores.filter((s) => s.warehouseId === warehouse.id);
    const plans = planTransfers(
      stores,
      stocks.get(warehouse.id) ?? new Map(),
      stocks,
      ctx.storeTargets,
      day.index,
    );
    for (const plan of plans) {
      for (const lines of chunk(plan.lines, ctx.profile.maxLinesPerDocument)) {
        documents.push({
          storeId: plan.storeId,
          warehouseId: warehouse.id,
          lines,
        });
      }
    }
  }

  const start = localTime(ctx.timeZone, day.date, 9);
  const looseEnds = day.daysLeft < LOOSE_ENDS_DAYS;
  const shipped: ShippedTransfer[] = [];
  for (const [i, doc] of documents.entries()) {
    const at = spread(start, 2 * HOUR_MS, i, documents.length);
    const created = await services.transfers.create(
      master.admin,
      createStockTransferRequestSchema.parse({
        fromLocationId: doc.warehouseId,
        toLocationId: doc.storeId,
        items: doc.lines,
      }),
    );
    const id = created.transfer.id;
    const roll = random.next();
    ctx.documents++;
    if (roll < CANCELLED_SHARE) {
      await services.transfers.cancel(master.admin, id);
      await backdateStep(db, {
        type: 'stock_transfer',
        id,
        at,
        columns: ['created_at', 'cancelled_at'],
      });
    } else if (looseEnds && roll < CANCELLED_SHARE + DRAFT_SHARE) {
      await backdateStep(db, {
        type: 'stock_transfer',
        id,
        at,
        columns: ['created_at'],
      });
    } else {
      await services.transfers.ship(master.admin, id);
      await backdateStep(db, {
        type: 'stock_transfer',
        id,
        at,
        columns: ['created_at', 'shipped_at'],
        movementTypes: ['transfer_out'],
      });
      shipped.push({
        id,
        storeId: doc.storeId,
        lines: doc.lines,
        shippedAt: at,
      });
    }
  }

  const arriving = shipped
    .filter(() => day.daysLeft > 0 || !random.chance(IN_TRANSIT_SHARE))
    .map((transfer) => ({
      ...transfer,
      receivedAt: new Date(
        transfer.shippedAt.getTime() + random.int(60, 180) * MINUTE_MS,
      ),
    }))
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  for (const transfer of arriving) {
    const store = master.stores.find((s) => s.id === transfer.storeId);
    if (!store) continue;
    const received = planLosses(transfer.lines, random, LOSS_PROBABILITY);
    const florist = store.florists[day.index % store.florists.length];
    await services.transfers.receive(
      florist,
      transfer.id,
      receiveStockTransferRequestSchema.parse({ items: received }),
    );
    const lost = received.some((r, i) => r.qtyReceived < transfer.lines[i].qty);
    await backdateStep(db, {
      type: 'stock_transfer',
      id: transfer.id,
      at: transfer.receivedAt,
      columns: lost ? ['received_at'] : ['received_at', 'closed_at'],
      movementTypes: ['transfer_in', 'transfer_loss'],
    });
    if (lost && day.daysLeft >= REVIEW_DAYS) {
      ctx.pendingCloses.push({ id: transfer.id });
    }
  }
}

/** The admin closes yesterday's transfers that arrived short, at 08:00. */
export async function closePendingTransfers(
  ctx: SimContext,
  day: DayInfo,
): Promise<void> {
  const at = localTime(ctx.timeZone, day.date, 8);
  for (const { id } of ctx.pendingCloses.splice(0)) {
    await ctx.services.transfers.close(
      ctx.master.admin,
      id,
      closeStockTransferRequestSchema.parse({}),
    );
    await backdateStep(ctx.db, {
      type: 'stock_transfer',
      id,
      at,
      columns: ['closed_at'],
    });
  }
}
