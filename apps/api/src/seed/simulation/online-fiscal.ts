import { backdateOnlineShifts } from '../backdate.js';
import { ONLINE_QUEUE } from '../../fiscal/fiscal-provider.js';
import { localTime } from './clock.js';
import type { DayInfo, SimContext } from './context.js';

/** The online shift of a simulated day is closed at the end of its business day. */
const CLOSE_AT = { hour: 23, minute: 59 };

/** Registrar runs of the online queue before the seed gives up (a bug, not a state). */
const MAX_REGISTRAR_RUNS = 100;

/**
 * Ends the online fiscal day (FSC-02): the online payments and refunds of the
 * day recorded their receipts in real time and opened a shift with the first
 * one; the shift is closed (Z-report), the online queue registered with the
 * stub and the shift with its documents moved to the simulated day, as the
 * counter's are (`registerShiftDocuments`). `mark` is a UUIDv7 taken before
 * the day's first online payment. A day without online receipts does nothing.
 */
export async function closeOnlineFiscalDay(
  ctx: SimContext,
  day: DayInfo,
  mark: string,
): Promise<void> {
  const { db, services, timeZone } = ctx;
  const closed = await db.transaction((tx) =>
    services.fiscalDocuments.closeOnlineShift(tx, { force: true }),
  );
  if (!closed) return;
  for (let run = 0; run < MAX_REGISTRAR_RUNS; run += 1) {
    const outcome = await services.fiscalRegistrar.processQueue(ONLINE_QUEUE);
    if (outcome === 'empty') {
      await backdateOnlineShifts(
        db,
        mark,
        day.date.toISOString().slice(0, 10),
        localTime(timeZone, day.date, CLOSE_AT.hour, CLOSE_AT.minute),
      );
      return;
    }
    if (outcome !== 'waiting') {
      throw new Error(`The online fiscal queue stopped: ${outcome}`);
    }
  }
  throw new Error('The online fiscal queue did not empty');
}
