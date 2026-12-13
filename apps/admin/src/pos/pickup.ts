import type { Failure } from '#/server/failure';
import type { HandoverResult } from '#/server/pos-pickups.functions';
import type { Change } from '#/pos/ticket';

export type PaymentMethod = 'pos_cash' | 'pos_card';

/** The search box text as the API takes it: trimmed, at most 100 characters, none when empty. */
export function pickupQuery(text: string): string | undefined {
  const needle = text.trim().slice(0, 100);
  return needle === '' ? undefined : needle;
}

/** The pickup deadline has passed (the order still waits at the counter). */
export function isOverdue(
  pickupExpiresAt: string | null,
  now: Date = new Date(),
): boolean {
  if (pickupExpiresAt === null) return false;
  const deadline = Date.parse(pickupExpiresAt);
  return Number.isFinite(deadline) && deadline < now.getTime();
}

/** What the customer still owes, minor units; never negative. */
export function outstandingOf(order: {
  total: string;
  paymentTotal: string;
}): bigint {
  const owed = BigInt(order.total) - BigInt(order.paymentTotal);
  return owed > 0n ? owed : 0n;
}

/**
 * The body of the handover: an unpaid order carries the whole outstanding
 * amount shown (and the cash due shown, for cash), a paid one carries no payment.
 */
export function handoverPayload(
  outstanding: bigint,
  method: PaymentMethod,
  cashDue: bigint,
): {
  payment?: { method: PaymentMethod; amount: string; cashDue?: string };
} {
  if (outstanding <= 0n) return {};
  return {
    payment: {
      method,
      amount: outstanding.toString(),
      // The cash due is sent for cash only.
      ...(method === 'pos_cash' ? { cashDue: cashDue.toString() } : {}),
    },
  };
}

/** What the confirmation panel shows after a handover. */
export interface HandoverReceipt {
  number: string;
  /** Minor units paid at the counter; null when the order was paid online. */
  paid: string | null;
  /** Minor units taken in cash (the amount rounded to the shift's step); null unless paid in cash. */
  cashDue: string | null;
  method: PaymentMethod | null;
  change: Change;
}

export type HandoverOutcome =
  | { kind: 'done' }
  /** Nothing written: reload the order, show the new outstanding amount (minor units). */
  | { kind: 'totalChanged'; total: string; cashDue: string }
  /** Nothing written: the order is not what the screen showed; reload order and list. */
  | { kind: 'stale'; reason: 'notReady' | 'paymentRequired' | 'alreadyPaid' }
  | { kind: 'shiftNotOpen' }
  | { kind: 'failure'; failure: Failure };

/** Maps a handover answer to what the screen does next. */
export function classifyHandover(result: HandoverResult): HandoverOutcome {
  if (result.ok) return { kind: 'done' };
  switch (result.error) {
    case 'totalChanged':
      return {
        kind: 'totalChanged',
        total: (result as { total: string }).total,
        cashDue: (result as { cashDue: string }).cashDue,
      };
    case 'notReady':
    case 'paymentRequired':
    case 'alreadyPaid':
      return { kind: 'stale', reason: result.error };
    case 'shiftNotOpen':
      return { kind: 'shiftNotOpen' };
    default:
      return { kind: 'failure', failure: result as Failure };
  }
}
