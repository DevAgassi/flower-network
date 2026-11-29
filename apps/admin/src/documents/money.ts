import { currencyFractionDigits, parseMoneyInput } from '@flower/i18n';

/** The network sells and buys in one currency; every money display and input uses these. */
export const CURRENCY = 'UAH';
const FRACTION_DIGITS = currencyFractionDigits(CURRENCY);

/** Mirrors `MAX_MONEY_INPUT` of the API: 100 000 000 UAH in kopecks. */
export const MAX_MONEY_INPUT = 10_000_000_000n;

export type CostParse =
  | { ok: true; kopecks: bigint }
  | { ok: false; problem: 'invalid' | 'tooLarge' };

/** Text of a money field → kopecks, or the problem to show next to the field. */
export function parseCost(text: string): CostParse {
  const kopecks = parseMoneyInput(text, FRACTION_DIGITS);
  if (kopecks === null) return { ok: false, problem: 'invalid' };
  if (kopecks > MAX_MONEY_INPUT) return { ok: false, problem: 'tooLarge' };
  return { ok: true, kopecks };
}
