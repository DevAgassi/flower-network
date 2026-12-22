import { ilike, or, type SQL } from 'drizzle-orm';
import { likePattern } from '../database/like-pattern.js';
import { phoneContains } from '../database/phone-search.js';
import { orders } from './orders.schema.js';

/**
 * Staff search over orders (ADM-08): a part of the number, the buyer's name or
 * email (case-insensitive, `%` and `_` literal) or, for a term written like a
 * phone, its digits inside the buyer's phone (`phoneContains`). Every field
 * needs its own trigram index (`orders_*_trgm_idx`): one field without an index
 * makes the whole search read the table (docs/modules/orders/orders.md).
 */
export function orderSearchCondition(q: string): SQL {
  const contains = likePattern(q);
  return or(
    ilike(orders.number, contains),
    ilike(orders.contactName, contains),
    ilike(orders.contactEmail, contains),
    phoneContains(orders.contactPhone, q),
  )!;
}
