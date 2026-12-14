import type { Database } from '../../database/database.module.js';
import type { SeedProfile } from '../profiles.js';
import type { Random } from '../random.js';
import type { MasterData, StockableVariant } from '../seed-types.js';
import type { SeedServices } from '../services.js';
import type { OnlineState } from './online-orders.js';

/** One simulated day. */
export interface DayInfo {
  index: number;
  /** UTC midnight standing for the calendar date. */
  date: Date;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** Days left after this one; 0 on yesterday, the last simulated day. */
  daysLeft: number;
}

/** A received transfer with a loss, closed by the admin the next morning. */
export interface PendingClose {
  id: string;
}

/** Everything the day steps share. */
export interface SimContext {
  services: SeedServices;
  db: Database;
  master: MasterData;
  profile: SeedProfile;
  /** IANA time zone of the network (settings): the clock of the simulation. */
  timeZone: string;
  random: Random;
  variantById: Map<string, StockableVariant>;
  /** Shelf life in days of a variant or stocked kit (null: never wilts). */
  shelfLifeOf: (variantId: string) => number | null | undefined;
  /** Store -> variant -> level the store keeps. */
  storeTargets: Map<string, Map<string, number>>;
  /** Store -> stocked kit -> bouquets the store keeps assembled. */
  kitTargets: Map<string, Map<string, number>>;
  /** Warehouse -> variant -> level it keeps (the served stores' levels x 1.5). */
  warehouseTargets: Map<string, Map<string, number>>;
  pendingCloses: PendingClose[];
  /** Online orders of the run that are not finished yet (`online-orders.ts`). */
  online: OnlineState;
  /** Documents created so far, for the progress line. */
  documents: number;
  /** Returns received so far (ORD-04): the last days force one when there is none. */
  returnsReceived: number;
  /** Refunds made so far (PAY-03): the last days force one of each kind when there is none. */
  refundStats: {
    online: number;
    counter: number;
    cancelled: number;
    pending: number;
    /** Received returns closed without a refund (PAY-06). */
    waived: number;
  };
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    parts.push(items.slice(i, i + size));
  }
  return parts;
}
