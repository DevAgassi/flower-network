import { createGoodsReceiptRequestSchema } from '../../procurement/goods-receipts.contract.js';
import { backdateStep } from '../backdate.js';
import type { StockGroup } from '../network-data.js';
import { spread, localTime } from './clock.js';
import { chunk, type DayInfo, type SimContext } from './context.js';
import { planReceipt, type ReceiptLine } from './plan.js';

const HOUR_MS = 3_600_000;
const FLOWER_GROUPS: StockGroup[] = ['flowers', 'greenery'];
export const DURABLE_GROUPS: StockGroup[] = ['packaging', 'gifts', 'plants'];
/** Packaging, gifts and plants are delivered every two weeks. */
export const DURABLE_PERIOD_DAYS = 14;
/** Only the last days keep drafts and cancelled receipts, as a real week would. */
const LOOSE_ENDS_DAYS = 3;

/** Which groups the warehouses receive on a day: all on day 0, then by schedule. */
export function receiptGroups(day: DayInfo): StockGroup[] {
  if (day.index === 0) return [...FLOWER_GROUPS, ...DURABLE_GROUPS];
  const groups: StockGroup[] = [];
  if ([1, 3, 5].includes(day.weekday)) groups.push(...FLOWER_GROUPS);
  if (day.index % DURABLE_PERIOD_DAYS === 0) groups.push(...DURABLE_GROUPS);
  return groups;
}

interface PlannedReceipt {
  warehouseId: string;
  supplierId: string;
  lines: ReceiptLine[];
}

/**
 * Goods receipts at the warehouses, 07:00-08:30 network local time, one document per
 * supplier and group (split by `maxLinesPerDocument`). In the last days a few
 * stay drafts or are cancelled. `stocks` is the morning state per warehouse.
 */
export async function runReceipts(
  ctx: SimContext,
  day: DayInfo,
  stocks: ReadonlyMap<string, ReadonlyMap<string, number>>,
): Promise<void> {
  const groups = receiptGroups(day);
  if (!groups.length) return;
  const random = ctx.random.fork(`day${day.index}:receipts`);
  const planned: PlannedReceipt[] = [];
  for (const warehouse of ctx.master.warehouses) {
    for (const group of groups) {
      const suppliers = ctx.master.suppliers.filter((s) =>
        s.groups.includes(group),
      );
      if (!suppliers.length) continue;
      const variants = ctx.master.variants.filter((v) => v.group === group);
      for (const [i, supplier] of suppliers.entries()) {
        const lines = planReceipt(
          variants.filter((_, n) => n % suppliers.length === i),
          stocks.get(warehouse.id) ?? new Map(),
          ctx.warehouseTargets.get(warehouse.id) ?? new Map(),
          random,
        );
        for (const part of chunk(lines, ctx.profile.maxLinesPerDocument)) {
          planned.push({
            warehouseId: warehouse.id,
            supplierId: supplier.id,
            lines: part,
          });
        }
      }
    }
  }

  const start = localTime(ctx.timeZone, day.date, 7);
  const looseEnds = day.daysLeft < LOOSE_ENDS_DAYS;
  for (const [i, receipt] of planned.entries()) {
    const at = spread(start, 1.5 * HOUR_MS, i, planned.length);
    const input = createGoodsReceiptRequestSchema.parse({
      supplierId: receipt.supplierId,
      locationId: receipt.warehouseId,
      receivedAt: at.toISOString(),
      supplierDocument: `INV-${day.date.toISOString().slice(0, 10)}-${i + 1}`,
      items: receipt.lines.map((l) => ({
        variantId: l.variantId,
        qty: l.qty,
        unitCost: l.unitCost.toString(),
      })),
    });
    const { db, master } = ctx;
    const receipts = ctx.services.receipts;
    const created = await receipts.create(master.admin, input);
    const roll = looseEnds ? random.next() : 1;
    if (roll < 0.03) {
      await backdateStep(db, {
        type: 'goods_receipt',
        id: created.receipt.id,
        at,
        columns: ['created_at'],
      });
    } else if (roll < 0.05) {
      await receipts.cancel(master.admin, created.receipt.id);
      await backdateStep(db, {
        type: 'goods_receipt',
        id: created.receipt.id,
        at,
        columns: ['created_at', 'cancelled_at'],
      });
    } else {
      await receipts.post(master.admin, created.receipt.id);
      await backdateStep(db, {
        type: 'goods_receipt',
        id: created.receipt.id,
        at,
        columns: ['created_at', 'posted_at'],
        movementTypes: ['receipt'],
      });
    }
    ctx.documents++;
  }
}
