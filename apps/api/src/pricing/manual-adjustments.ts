/**
 * Discounts and fees a person puts on a counter ticket (POS-06), turned into
 * `manual` adjustments of the calculator, and the share of the ticket they
 * take off. Pure: no I/O; every amount is an integer in minor units.
 */
import {
  type AdjustmentInput,
  calculatePrice,
  type PriceBreakdown,
  type PricedLine,
} from './price-calculation.js';
import { percentOf } from './promotion-engine.js';

/** Why a person changed the price; `florist_fee` is the only charge. */
export const MANUAL_ADJUSTMENT_REASONS = [
  'regular_customer',
  'quality',
  'apology',
  'other',
  'florist_fee',
] as const;
export type ManualAdjustmentReason = (typeof MANUAL_ADJUSTMENT_REASONS)[number];

/** Reasons a discount may have. */
export const DISCOUNT_REASONS = [
  'regular_customer',
  'quality',
  'apology',
  'other',
] as const satisfies readonly ManualAdjustmentReason[];

/** A discount as the cashier typed it; an `amount` is off the whole line or ticket. */
export interface ManualDiscount {
  value: { percent: number } | { amount: bigint };
  reason: (typeof DISCOUNT_REASONS)[number];
  note: string | null;
}

export interface TicketLine extends PricedLine<string | null> {
  /** The florist's work on one piece, `> 0`; only custom bouquets have it. */
  fee?: bigint | null;
  discount?: ManualDiscount | null;
}

export interface ManualAdjustment extends AdjustmentInput {
  source: 'manual';
  reason: ManualAdjustmentReason;
  note: string | null;
}

/** The calculator returns adjustments with their own fields, so the reason survives it. */
export function isManualAdjustment<A extends AdjustmentInput>(
  adjustment: A,
): adjustment is A & ManualAdjustment {
  return adjustment.source === 'manual' && 'reason' in adjustment;
}

/** The fees of the ticket: one charge per line that has a fee. */
export function feeAdjustments(
  lines: readonly TicketLine[],
): ManualAdjustment[] {
  return lines.flatMap((line) => {
    if (line.fee === undefined || line.fee === null) return [];
    if (line.fee <= 0n) throw new Error(`Line ${line.key}: fee must be > 0`);
    return [
      manual('florist_fee', null, line.fee * BigInt(line.qty), {
        kind: 'line',
        lineKey: line.key,
      }),
    ];
  });
}

/**
 * The discounts of the ticket. The base of a line percent is the line with
 * its fee, the base of the ticket percent is the lines after their own
 * discounts. A percent rounds half up; one that rounds to zero is left out.
 */
export function discountAdjustments(
  lines: readonly TicketLine[],
  ticketDiscount: ManualDiscount | null,
): ManualAdjustment[] {
  const adjustments: ManualAdjustment[] = [];
  let rest = 0n;
  for (const line of lines) {
    const base = lineBase(line);
    const off = line.discount ? amountOff(base, line.discount) : 0n;
    if (line.discount && off > 0n) {
      adjustments.push(
        manual(line.discount.reason, line.discount.note, -off, {
          kind: 'line',
          lineKey: line.key,
        }),
      );
    }
    rest += off < base ? base - off : 0n;
  }
  if (ticketDiscount) {
    const off = amountOff(rest, ticketDiscount);
    if (off > 0n) {
      adjustments.push(
        manual(ticketDiscount.reason, ticketDiscount.note, -off, {
          kind: 'order',
        }),
      );
    }
  }
  return adjustments;
}

/**
 * The promotion's adjustments cut to what they take off the goods alone, so
 * a code never discounts a florist fee on the same line or ticket.
 */
export function promotionWithoutFees(
  lines: readonly PricedLine<string | null>[],
  promotion: readonly AdjustmentInput[],
): AdjustmentInput[] {
  return calculatePrice({ lines, adjustments: promotion })
    .adjustments.filter((a) => a.amount !== 0n)
    .map(({ requestedAmount: _requested, ...a }) => a);
}

/** What the manual discounts really took off (after clamping), `>= 0`. */
export function manualDiscountTotal(
  breakdown: Pick<PriceBreakdown<string | null>, 'adjustments'>,
): bigint {
  return breakdown.adjustments.reduce(
    (sum, a) => (a.source === 'manual' && a.amount < 0n ? sum - a.amount : sum),
    0n,
  );
}

/**
 * The smallest whole percent of the ticket (goods with fees) that covers the
 * discount; 0 without one. A discount of exactly `p` percent, on the ticket
 * or on every line, is `p` even when rounding gave it a minor unit more.
 */
export function discountShare(
  lines: readonly TicketLine[],
  discountTotal: bigint,
): number {
  if (discountTotal <= 0n) return 0;
  const bases = lines.map(lineBase);
  const ticket = bases.reduce((sum, b) => sum + b, 0n);
  const covers = (percent: number) => {
    const onTicket = percentOf(ticket, percent);
    const onLines = bases.reduce((sum, b) => sum + percentOf(b, percent), 0n);
    return discountTotal <= (onTicket > onLines ? onTicket : onLines);
  };
  for (let percent = 1; percent < 100; percent++) {
    if (covers(percent)) return percent;
  }
  return 100;
}

function lineBase(line: TicketLine): bigint {
  return (line.unitPrice + (line.fee ?? 0n)) * BigInt(line.qty);
}

function amountOff(base: bigint, { value }: ManualDiscount): bigint {
  if ('percent' in value) {
    if (
      !Number.isInteger(value.percent) ||
      value.percent < 1 ||
      value.percent > 100
    ) {
      throw new Error('A discount percent must be an integer 1–100');
    }
    return percentOf(base, value.percent);
  }
  if (value.amount <= 0n) throw new Error('A discount amount must be > 0');
  return value.amount;
}

function manual(
  reason: ManualAdjustmentReason,
  note: string | null,
  amount: bigint,
  target: AdjustmentInput['target'],
): ManualAdjustment {
  // The label is the reason's code; screens translate the reason.
  return {
    source: 'manual',
    sourceId: null,
    label: reason,
    target,
    amount,
    reason,
    note,
  };
}
