/**
 * Pages of the storefront by the first segment after the language
 * (`/uk/cart`). Neither a category tree nor a content page can take one of
 * these names: its address would never be opened. A test of the storefront
 * compares the list with its routes.
 */
export const STOREFRONT_PAGES = [
  'a',
  'account',
  'blog',
  'cart',
  'checkout',
  'holidays',
  'news',
  'orders',
  'p',
  'preview',
  'products',
  's',
  'stores',
] as const;

/** One segment of an address, lowercase, that is none of the given names. */
export function segmentPattern(reserved: readonly string[]): RegExp {
  return new RegExp(`^(?!(?:${reserved.join('|')})$)[a-z0-9]+(-[a-z0-9]+)*$`);
}
