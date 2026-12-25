import type { Product } from '#/server/products.functions';

/**
 * Whether customers can open the page of a product, and if not, why. Mirrors
 * the rule of the storefront API: active, with a sellable variant that has a
 * price. Stock does not matter: a product that is out of stock keeps its page.
 */
export function storefrontVisibility(
  product: Pick<Product, 'status' | 'variants' | 'sellableVariantIds'>,
): 'visible' | 'draft' | 'unpriced' {
  if (product.status !== 'active') return 'draft';
  const priced = product.variants.some(
    ({ id, price }) =>
      price !== null && product.sellableVariantIds.includes(id),
  );
  return priced ? 'visible' : 'unpriced';
}
