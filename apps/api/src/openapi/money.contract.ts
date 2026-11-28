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
