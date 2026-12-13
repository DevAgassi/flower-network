import { currencyFractionDigits, parseMoneyInput } from '@flower/i18n';

/** Mirrors `MAX_MONEY_INPUT` of the API: 10^10 minor units of the network currency. */
export const MAX_MONEY_INPUT = 10_000_000_000n;

export type CostParse =
  { ok: true; amount: bigint } | { ok: false; problem: 'invalid' | 'tooLarge' };

/** Text of a money field → minor units of `currency`, or the problem to show next to the field. */
export function parseCost(text: string, currency: string): CostParse {
  const amount = parseMoneyInput(text, currencyFractionDigits(currency));
  if (amount === null) return { ok: false, problem: 'invalid' };
  if (amount > MAX_MONEY_INPUT) return { ok: false, problem: 'tooLarge' };
  return { ok: true, amount };
}

export type PriceParse =
  | { ok: true; amount: bigint | null }
  | { ok: false; problem: 'invalid' | 'tooLarge' | 'zero' };

/** Text of an optional selling-price field: empty is "no price" (null), zero is rejected (the API needs > 0). */
export function parsePrice(text: string, currency: string): PriceParse {
  if (text.trim() === '') return { ok: true, amount: null };
  const parsed = parseCost(text, currency);
  if (!parsed.ok) return parsed;
  if (parsed.amount === 0n) return { ok: false, problem: 'zero' };
  return { ok: true, amount: parsed.amount };
}

/** A signed amount for a rounding line: "+0,05 ₴" or "-0,20 ₴" (`format` shows the absolute value). */
export function signed(
  amount: bigint,
  format: (amount: bigint) => string,
): string {
  return `${amount < 0n ? '-' : '+'}${format(amount < 0n ? -amount : amount)}`;
}
