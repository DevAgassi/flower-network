import { Logger } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/database.module.js';
import type { SeedProfile } from '../profiles.js';
import type { Random } from '../random.js';
import type { MasterData } from '../seed-types.js';
import type { SeedServices } from '../services.js';
import { addDays, isoWeekday, utcDay } from './clock.js';
import type { DayInfo, SimContext } from './context.js';
import { readStockedKits, runAssemblies } from './assemblies.js';
import {
  createOnlineState,
  onlineTimeline,
  runOnlinePlacements,
  runOnlinePreparation,
} from './online-orders.js';
import { readSellable, runSales } from './sales.js';
import { runCounts } from './counts.js';
import { receiptGroups, runReceipts } from './receipts.js';
import { readStocks } from './state.js';
import { buildTargets } from './targets.js';
import { closePendingTransfers, runTransfers } from './transfers.js';
import { closeOnlineFiscalDay } from './online-fiscal.js';
import { runRefunds } from './refunds.js';
import { runReturns } from './returns.js';
import { kitShelfLifeLookup, runWriteOffs } from './write-offs.js';

const PROGRESS_EVERY_DAYS = 10;
const logger = new Logger('Seed');

export interface SimulationOptions {
  days: number;
  today: Date;
  /** IANA time zone of the network (settings). */
  timeZone: string;
}

/**
 * Plays the history day by day, from `today - days` to yesterday, in
 * chronological order. A day: pending transfers close (08:00), receipts, transfers,
 * online placements (11:00-14:45), assemblies (15:00), online preparation
 * (15:05-15:26), counter sales with online handovers and courier events
 * (15:30-19:30), write-offs (20:00), returns (20:10), refunds (20:12), the online fiscal shift closes (23:59), counts. Every day starts from the stock the database holds;
 * documents go through the services and are moved to their business time
 * right after each step (see `backdateStep`). Returns the number of
 * documents created.
 */
export async function simulateHistory(
  services: SeedServices,
  db: Database,
  master: MasterData,
  profile: SeedProfile,
  random: Random,
  options: SimulationOptions,
): Promise<number> {
  const stockedKits = await readStockedKits(db);
  const sellable = await readSellable(
    services,
    db,
    master.variants.map((v) => v.id),
    stockedKits.map((k) => k.id),
  );
  // Only kits the counter sells are assembled: others would only wilt.
  const kits = stockedKits.filter((k) => sellable.kitIds.has(k.id));
  const targets = buildTargets(
    master,
    profile,
    random.fork('targets'),
    sellable,
    kits,
  );
  const variantById = new Map(master.variants.map((v) => [v.id, v]));
  const ctx: SimContext = {
    services,
    db,
    master,
    profile,
    timeZone: options.timeZone,
    random,
    variantById,
    shelfLifeOf: kitShelfLifeLookup(variantById, stockedKits),
    ...targets,
    pendingCloses: [],
    online: await createOnlineState(services, db),
    documents: 0,
    returnsReceived: 0,
    refundStats: { online: 0, counter: 0, cancelled: 0, pending: 0, waived: 0 },
  };
  const locationIds = [
    ...master.warehouses.map((w) => w.id),
    ...master.stores.map((s) => s.id),
  ];
  const today = utcDay(options.today);
  const started = Date.now();

  for (let index = 0; index < options.days; index++) {
    const date = addDays(today, index - options.days);
    const day: DayInfo = {
      index,
      date,
      weekday: isoWeekday(date),
      daysLeft: options.days - 1 - index,
    };
    // Rows made from here on, including the online receipts, are this day's.
    const dayMark = uuidv7();
    await closePendingTransfers(ctx, day);
    let stocks = await readStocks(db, locationIds);
    if (receiptGroups(day).length) {
      await runReceipts(ctx, day, stocks);
      stocks = await readStocks(db, locationIds);
    }
    await runTransfers(ctx, day, stocks);
    // Online orders reserve stock from 11:00; every step that moves stock
    // runs in the order of its business time (the ledger must stay in time
    // order): placements, assemblies, preparation, then the sales window
    // with the handovers and courier events, then write-offs and counts.
    await runOnlinePlacements(ctx, day, sellable);
    await runAssemblies(ctx, day, kits);
    await runOnlinePreparation(ctx, day);
    await runSales(ctx, day, sellable, (store, shift) =>
      onlineTimeline(ctx, day, store, shift.cashRoundingStep),
    );
    ctx.online.active.clear();
    await runWriteOffs(ctx, day);
    await runReturns(ctx, day);
    await runRefunds(ctx, day);
    await closeOnlineFiscalDay(ctx, day, dayMark);
    await runCounts(ctx, day);
    if ((index + 1) % PROGRESS_EVERY_DAYS === 0 || day.daysLeft === 0) {
      const seconds = (Date.now() - started) / 1000;
      const eta = (seconds / (index + 1)) * day.daysLeft;
      logger.log(
        `Day ${index + 1}/${options.days}: ${ctx.documents} documents, ${Math.round(seconds)} s, ${(ctx.documents / Math.max(seconds, 1)).toFixed(1)} docs/s, ETA ${Math.round(eta / 60)} min`,
      );
    }
  }
  return ctx.documents;
}
