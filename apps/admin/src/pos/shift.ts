import { parseCost } from '#/documents/money';
import type { ConflictError } from '#/server/failure';

/** Mirrors `MAX_CASH_REASON` and `MAX_CLOSE_NOTE` of apps/api/src/pos/pos.contract.ts. */
export const MAX_CASH_REASON = 200;
export const MAX_CLOSE_NOTE = 500;

const CONFLICTS: Record<string, ConflictError> = {
  shift_not_open: 'shiftNotOpen',
  shift_already_open: 'shiftAlreadyOpen',
  shift_closed: 'shiftClosed',
  insufficient_cash: 'insufficientCash',
  idempotency_key_reused: 'idempotencyKeyReused',
};

/** The error a 409 `code` of a shift call stands for; undefined for any other code. */
export function shiftConflictError(
  code: string | undefined,
): ConflictError | undefined {
  return code !== undefined && Object.hasOwn(CONFLICTS, code)
    ? CONFLICTS[code]
    : undefined;
}

export type AmountParse =
  | { ok: true; amount: bigint }
  | { ok: false; problem: 'invalid' | 'tooLarge' | 'zero' };

/** Text of a cash field → minor units. Zero is accepted only with `allowZero` (opening and counted cash; a movement must be > 0). */
export function parseCashAmount(
  text: string,
  currency: string,
  allowZero: boolean,
): AmountParse {
  const parsed = parseCost(text, currency);
  if (!parsed.ok) return parsed;
  if (parsed.amount === 0n && !allowZero) {
    return { ok: false, problem: 'zero' };
  }
  return { ok: true, amount: parsed.amount };
}

/** A required text of 1..`max` characters after trimming; null when it does not fit. */
export function trimmedText(text: string, max: number): string | null {
  const value = text.trim();
  return value.length >= 1 && value.length <= max ? value : null;
}

/** An optional text of up to `max` characters: '' → undefined; false when too long. */
export function optionalText(
  text: string,
  max: number,
): string | undefined | false {
  const value = text.trim();
  if (value === '') return undefined;
  return value.length <= max ? value : false;
}

/** `YYYY-MM-DD` of an instant in a time zone. */
function dayIn(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Whether a shift opened at `openedAt` (ISO) was opened on an earlier calendar day than `now`, in `timeZone`. */
export function openedOnEarlierDay(
  openedAt: string,
  now: Date,
  timeZone: string,
): boolean {
  return dayIn(new Date(openedAt), timeZone) < dayIn(now, timeZone);
}

export type DifferenceKind = 'short' | 'surplus' | 'even';

/** Counted − expected: negative is a shortage, positive a surplus. Null (an open shift) has none. */
export function differenceKind(
  difference: string | bigint | null,
): DifferenceKind | null {
  if (difference === null) return null;
  const value = BigInt(difference);
  return value < 0n ? 'short' : value > 0n ? 'surplus' : 'even';
}

/** The difference for display: a surplus gets a plus sign, a shortage keeps its minus. */
export function signedAmount(
  difference: string | bigint,
  format: (amount: bigint) => string,
): string {
  const value = BigInt(difference);
  return value > 0n ? `+${format(value)}` : format(value);
}
