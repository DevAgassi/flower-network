import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../../identity/authenticated-user.js';
import {
  backdateCashOperation,
  backdateFiscalDocuments,
  backdateShiftClose,
  backdateShiftOpen,
} from '../backdate.js';
import type { Random } from '../random.js';
import { localTime } from './clock.js';
import type { DayInfo, SimContext } from './context.js';

/** The cash left in the drawer overnight, minor units (1 000 in major units). */
export const FLOAT_CASH = 100_000n;
/** About one shift in twenty is counted short. */
export const SHORT_CHANCE = 1 / 20;
const SHORT_MIN = 100;
const SHORT_MAX = 5000;
const SHORT_NOTES = [
  'Change given out by mistake',
  'Short count, to be checked',
  'Petty expense without a receipt',
] as const;

const OPEN_AT = { hour: 8, minute: 30 };
const COLLECTION_AT = { hour: 19, minute: 50 };
const CLOSE_AT = { hour: 20, minute: 0 };

export interface ClosePlan {
  /** Cash taken to the bank (a `cash_out`); 0 when the drawer holds no more than the float. */
  collection: bigint;
  countedCash: bigint;
  note?: string;
}

/**
 * How the day ends: the cash above the float is collected, then the drawer is
 * counted; about one count in twenty is short by 1-50 in major units, with a
 * note. Never counts below zero.
 */
export function planClose(expected: bigint, random: Random): ClosePlan {
  const collection = expected > FLOAT_CASH ? expected - FLOAT_CASH : 0n;
  const left = expected - collection;
  if (!random.chance(SHORT_CHANCE) || left === 0n) {
    return { collection, countedCash: left };
  }
  const short = BigInt(random.int(SHORT_MIN, SHORT_MAX));
  return {
    collection,
    countedCash: short > left ? 0n : left - short,
    note: random.pick(SHORT_NOTES),
  };
}

/** A store's day at the drawer: who opens, who closes, the shift id. */
export interface StoreShift {
  shiftId: string;
  locationId: string;
  closer: AuthenticatedUser;
  /** The shift's cash rounding step (POS-07), copied from the settings at open. */
  cashRoundingStep: number | null;
}

/**
 * Opens the store's shift at 08:30 with the cash counted at the last close
 * (the float on the first day), through `CashShifts` as a florist of the store.
 */
export async function openStoreShift(
  ctx: SimContext,
  day: DayInfo,
  store: { id: string; florists: AuthenticatedUser[] },
): Promise<StoreShift> {
  const { db, services, timeZone } = ctx;
  const opener = store.florists[day.index % store.florists.length];
  const closer = store.florists[(day.index + 1) % store.florists.length];
  const { lastClosed } = await services.cashShifts.current(opener, store.id);
  const view = await services.cashShifts.open(
    opener,
    store.id,
    lastClosed?.countedCash ?? FLOAT_CASH,
  );
  await backdateShiftOpen(
    db,
    view.shift.id,
    localTime(timeZone, day.date, OPEN_AT.hour, OPEN_AT.minute),
  );
  ctx.documents++;
  return {
    shiftId: view.shift.id,
    locationId: store.id,
    closer,
    cashRoundingStep: view.shift.cashRoundingStep,
  };
}

/**
 * Ends the day: collects the cash above the float at 19:50 and closes the
 * shift at 20:00, counted = expected except for the odd short count. The
 * draws come from the store's own fork, so the sales stay deterministic.
 */
export async function closeStoreShift(
  ctx: SimContext,
  day: DayInfo,
  shift: StoreShift,
  random: Random,
): Promise<void> {
  const { db, services, timeZone } = ctx;
  const { closer } = shift;
  const current = await services.cashShifts.get(closer, shift.shiftId);
  const plan = planClose(current.summary.expectedCash, random);
  if (plan.collection > 0n) {
    const { operation } = await services.cashShifts.addOperation(
      closer,
      shift.shiftId,
      randomUUID(),
      { kind: 'cash_out', amount: plan.collection, reason: 'Collection' },
    );
    await backdateCashOperation(
      db,
      operation.id,
      localTime(timeZone, day.date, COLLECTION_AT.hour, COLLECTION_AT.minute),
    );
  }
  await services.cashShifts.close(closer, shift.shiftId, {
    countedCash: plan.countedCash,
    note: plan.note,
  });
  await backdateShiftClose(
    db,
    shift.shiftId,
    localTime(timeZone, day.date, CLOSE_AT.hour, CLOSE_AT.minute),
  );
  await registerShiftDocuments(ctx, shift);
}

/** Registrar runs of one store's queue before the seed gives up (a bug, not a state). */
const MAX_REGISTRAR_RUNS = 100;

/**
 * Registers the fiscal documents of the store's shift with the stub (FSC-01),
 * as the registrar does in production, then moves them to their simulated
 * times. The outbox wake-up is discarded in the seed, so this runs the queue.
 */
async function registerShiftDocuments(
  ctx: SimContext,
  shift: StoreShift,
): Promise<void> {
  const { db, services } = ctx;
  for (let run = 0; run < MAX_REGISTRAR_RUNS; run += 1) {
    const outcome = await services.fiscalRegistrar.processQueue({
      register: 'counter',
      locationId: shift.locationId,
    });
    if (outcome === 'empty') {
      await backdateFiscalDocuments(db, shift.shiftId);
      return;
    }
    if (outcome !== 'waiting') {
      throw new Error(
        `The fiscal queue of store ${shift.locationId} stopped: ${outcome}`,
      );
    }
  }
  throw new Error(
    `The fiscal queue of store ${shift.locationId} did not empty`,
  );
}
