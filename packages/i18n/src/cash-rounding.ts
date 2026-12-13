/**
 * Cash rounding (POS-07). Where the smallest coins are withdrawn, a purchase
 * paid in cash is rounded to the smallest coin still in use: in Ukraine to
 * 50 kopecks since 2025-10-01 (NBU resolution 115: 1–24 down to 00, 25–49 up
 * to 50, 51–74 down to 50, 75–99 up to the next unit), to 10 kopecks before.
 * Both rules are "round half up to a multiple of the step", so the step (in
 * minor units) is the whole setting. Card payments are never rounded.
 */

import { currencyFractionDigits } from './money.js';

/**
 * The steps a cash amount of `currency` can be rounded to: every divisor of
 * one major unit above one minor unit, ascending (UAH: 2, 4, 5, 10, 20, 25,
 * 50, 100). Empty for a currency without minor units (JPY).
 */
export function cashRoundingSteps(currency: string): number[] {
  const unit = 10 ** currencyFractionDigits(currency);
  const steps: number[] = [];
  for (let step = 2; step <= unit; step++) {
    if (unit % step === 0) steps.push(step);
  }
  return steps;
}

/** True when `step` is one of `cashRoundingSteps(currency)`. */
export function isCashRoundingStep(step: number, currency: string): boolean {
  if (!Number.isInteger(step) || step < 2) return false;
  return 10 ** currencyFractionDigits(currency) % step === 0;
}

/**
 * The cash due for `amount` minor units: rounded half up to a multiple of
 * `step` (50: 12_324 → 12_300, 12_325 → 12_350, 12_375 → 12_400); `amount`
 * itself when `step` is null (no rounding). Throws `RangeError` for a
 * negative amount or a step that is not an integer above 1.
 */
export function roundCash(amount: bigint, step: number | null): bigint {
  if (amount < 0n) throw new RangeError('A cash amount is not negative');
  if (step === null) return amount;
  if (!Number.isInteger(step) || step < 2) {
    throw new RangeError(
      `Cash rounding step must be an integer above 1, got ${step}`,
    );
  }
  const unit = BigInt(step);
  const rest = amount % unit;
  const down = amount - rest;
  return rest * 2n >= unit ? down + unit : down;
}

/**
 * The rounding of a cash amount: `roundCash(amount, step) - amount`,
 * negative when rounded down, 0 without a step.
 */
export function cashRounding(amount: bigint, step: number | null): bigint {
  return roundCash(amount, step) - amount;
}
