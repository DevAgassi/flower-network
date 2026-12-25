import { minorToDecimal, toMinorUnits } from '@flower/i18n';
import type { ChartRow } from '#/components/charts/chart';

/**
 * Where an amount is drawn: major units as a plain number. Only a coordinate;
 * every figure that is shown is formatted from the original string.
 */
export function moneyCoordinate(amount: string, fractionDigits: number) {
  return Number(minorToDecimal(toMinorUnits(amount), fractionDigits));
}

/** A chart row of money amounts, given as strings of minor units. */
export function moneyRow(
  id: string,
  label: string,
  amounts: Record<string, string>,
  money: { fractionDigits: number; format: (amount: string) => string },
): ChartRow {
  const entries = Object.entries(amounts);
  return {
    id,
    label,
    values: Object.fromEntries(
      entries.map(([key, amount]) => [
        key,
        moneyCoordinate(amount, money.fractionDigits),
      ]),
    ),
    texts: Object.fromEntries(
      entries.map(([key, amount]) => [key, money.format(amount)]),
    ),
  };
}
