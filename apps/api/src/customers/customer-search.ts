import { ilike, or, type SQL } from 'drizzle-orm';
import { likePattern } from '../database/like-pattern.js';
import { phoneContains } from '../database/phone-search.js';
import { customers } from './customers.schema.js';

/**
 * Staff search over customers: a part of the email or the name
 * (case-insensitive, `%` and `_` literal) or, for a term written like a phone,
 * its digits inside the contact or the verified phone (`phoneContains`).
 */
export function customerSearchCondition(q: string): SQL {
  return or(
    ilike(customers.email, likePattern(q)),
    ilike(customers.name, likePattern(q)),
    phoneContains(customers.phone, q),
    phoneContains(customers.verifiedPhone, q),
  )!;
}
