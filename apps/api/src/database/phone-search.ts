import { type SQL, sql, type SQLWrapper } from 'drizzle-orm';

/**
 * The digits of a search term that is written like a phone: digits, spaces and
 * `+ - . ( ) /`. Null below 3 digits (too short to match a phone) and for any
 * other text: the digits of `olena1985@example.com` or `R123` are no phone, and
 * would find the phones of strangers.
 */
export function phoneDigits(q: string): string | null {
  if (/[^\d\s+\-.()/]/.test(q)) return null;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 3 ? digits : null;
}

/**
 * The digits of the phone in `column`. An index on a phone search is declared
 * with this same expression: PostgreSQL uses it only for an identical one.
 */
export function phoneColumnDigits(column: SQLWrapper): SQL {
  return sql`regexp_replace(${column}, '[^0-9]', '', 'g')`;
}

/**
 * The phone in `column` holds the digits of `q`, every non-digit ignored on
 * both sides; undefined (no condition) when `q` is not written like a phone
 * or has fewer than 3 digits. A null phone never matches.
 */
export function phoneContains(column: SQLWrapper, q: string): SQL | undefined {
  const digits = phoneDigits(q);
  // Only digits go into the pattern, so it holds no wildcard to escape.
  return digits
    ? sql`${phoneColumnDigits(column)} like ${`%${digits}%`}`
    : undefined;
}
