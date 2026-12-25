/** Fewer letters find too much. */
const MIN_SEARCH = 3;

/** The API takes no more. */
const MAX_SEARCH = 200;

/** Whether `text` is `address`, perhaps with an entrance or a flat after it. */
function continues(text: string, address: string): boolean {
  if (!text.startsWith(address)) return false;
  const rest = text.slice(address.length);
  // `…, 2` is not the start of `…, 22`.
  return rest === '' || /^[\s,;.]/.test(rest);
}

/**
 * What to look for while the customer types; null when there is nothing to
 * suggest. After a house was found, the words behind it (a flat, a floor)
 * are the customer's own.
 */
export function searchText(text: string, house: string | null): string | null {
  const wanted = text.trim();
  if (wanted.length < MIN_SEARCH || wanted.length > MAX_SEARCH) return null;
  if (house && continues(text.trimStart(), house)) return null;
  return wanted;
}

interface Found {
  address: string;
  precision: 'house' | 'street';
}

/** The text of the field; behind a street the customer types the house. */
export function fieldText({ address, precision }: Found): string {
  return precision === 'street' ? `${address}, ` : address;
}

/**
 * What the address found at the pin does to the field. It is written only
 * over an empty field or over a text that came from the search itself
 * (`draft`); an address the customer typed or chose is never replaced, only
 * offered.
 */
export function pinEffect(
  current: string,
  draft: string | null,
  found: Found,
): 'fill' | 'offer' | 'keep' {
  if (!current.trim() || current === draft) return 'fill';
  if (found.precision === 'street') return 'keep';
  return continues(current.trimStart(), found.address) ? 'keep' : 'offer';
}
