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
