/**
 * Money formatting. Amounts are stored in minor units (kopecks for UAH) as
 * integers, and they never pass through a JavaScript `number` here: the
 * amount is turned into an exact decimal string with bigint arithmetic and
 * handed to `Intl.NumberFormat`, which formats decimal strings without
 * rounding them to a double (ES2023).
 */

/** An integer amount in minor units, as a bigint or its decimal string. */
export type MinorUnits = bigint | string;

const INTEGER = /^-?\d+$/;

const formatters = new Map<string, Intl.NumberFormat>();
const fractionDigits = new Map<string, number>();

function currencyFormatter(
  locale: string,
  currency: string,
): Intl.NumberFormat {
  const key = `${locale}|${currency}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    const digits = currencyFractionDigits(currency);
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/**
 * Number of minor-unit digits of a currency per ISO 4217, as `Intl` knows
 * it: 2 for UAH and EUR, 0 for JPY, 3 for KWD. Throws `RangeError` for a
 * code that is not a well-formed currency code.
 */
export function currencyFractionDigits(currency: string): number {
  let digits = fractionDigits.get(currency);
  if (digits === undefined) {
    digits =
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
    fractionDigits.set(currency, digits);
  }
  return digits;
}

/** Parses minor units; throws `RangeError` for anything but an integer. */
export function toMinorUnits(amount: MinorUnits): bigint {
  if (typeof amount === 'bigint') return amount;
  if (!INTEGER.test(amount)) {
    throw new RangeError(`Not an integer amount in minor units: "${amount}"`);
  }
  return BigInt(amount);
}

/**
 * Exact decimal string of an amount in minor units:
 * `(123456n, 2)` → `"1234.56"`, `(-5n, 2)` → `"-0.05"`, `(7n, 0)` → `"7"`.
 */
export function minorToDecimal(amount: bigint, fractionDigits: number): string {
  const negative = amount < 0n;
  const digits = (negative ? -amount : amount).toString();
  if (fractionDigits === 0) return negative ? `-${digits}` : digits;
  const padded = digits.padStart(fractionDigits + 1, '0');
  const whole = padded.slice(0, -fractionDigits);
  const fraction = padded.slice(-fractionDigits);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/**
 * Formats an amount in minor units for display:
 * `formatMoney(123456n, 'UAH', 'uk')` → `"1 234,56 ₴"`,
 * `formatMoney('123456', 'UAH', 'en')` → `"UAH 1,234.56"`.
 * A string amount is accepted because JSON carries bigint values as strings.
 */
export function formatMoney(
  amount: MinorUnits,
  currency: string,
  locale: string,
): string {
  const minor = toMinorUnits(amount);
  const decimal = minorToDecimal(minor, currencyFractionDigits(currency));
  return currencyFormatter(locale, currency).format(
    decimal as Intl.StringNumericLiteral,
  );
}
