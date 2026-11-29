import { z } from 'zod';

/**
 * Money in the API: an integer in minor units (kopecks for UAH), sent as a
 * string so it never passes through a JS number.
 */
export const moneyAmount = z
  .string()
  .regex(/^-?\d+$/)
  .meta({
    id: 'MoneyAmount',
    description:
      'Integer amount in minor units (kopecks for UAH), as a string so it never passes through a JS number',
  });

export function toMoney(value: bigint): string {
  return value.toString();
}

/** Upper bound of a money input: 100 000 000 UAH in kopecks. */
export const MAX_MONEY_INPUT = 10_000_000_000n;

/**
 * A non-negative money input (kopecks as a string, at most
 * `MAX_MONEY_INPUT`); parsed into a bigint after validation.
 */
export const moneyInput = z
  .string()
  .regex(/^\d{1,11}$/, 'Non-negative integer amount in kopecks')
  // A failed regex does not stop later checks: guard before BigInt().
  .refine(
    (v) => !/^\d+$/.test(v) || BigInt(v) <= MAX_MONEY_INPUT,
    'Amount is too large',
  )
  .pipe(z.transform((v) => BigInt(v)))
  .meta({
    description: `Non-negative integer amount in kopecks as a string, at most ${MAX_MONEY_INPUT}`,
    example: '12500',
  });
