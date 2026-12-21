import { ilike, or, type SQL, sql } from 'drizzle-orm';
import { likePattern } from '../database/like-pattern.js';
import { customers } from './customers.schema.js';

/** The digits of a search term; null below 3 digits (too short to match a phone). */
export function phoneDigits(q: string): string | null {
  const digits = q.replace(/\D/g, '');
  return digits.length >= 3 ? digits : null;
}

/**
 * Staff search over customers: a part of the email or the name
 * (case-insensitive, `%` and `_` literal) or, from 3 digits, those digits
 * inside the phone with every non-digit ignored on both sides.
 */
export function customerSearchCondition(q: string): SQL {
  const digits = phoneDigits(q);
  return or(
    ilike(customers.email, likePattern(q)),
    ilike(customers.name, likePattern(q)),
    // Only digits go into the pattern, so it holds no wildcard to escape.
    digits
      ? sql`regexp_replace(coalesce(${customers.phone}, ''), '[^0-9]', '', 'g') like ${`%${digits}%`}`
      : undefined,
  )!;
}
