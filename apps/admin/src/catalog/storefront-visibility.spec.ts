import { describe, expect, it } from 'vitest';
import { storefrontVisibility } from './storefront-visibility';

type Product = Parameters<typeof storefrontVisibility>[0];

const product = (
  status: Product['status'],
  prices: Record<string, string | null>,
  sellableVariantIds: string[],
) =>
  ({
    status,
    variants: Object.entries(prices).map(([id, price]) => ({ id, price })),
    sellableVariantIds,
  }) as Product;

describe('storefrontVisibility', () => {
  it('shows an active product with one priced variant', () => {
    expect(
      storefrontVisibility(
        product('active', { a: null, b: '1000' }, ['a', 'b']),
      ),
    ).toBe('visible');
  });

  it('names the draft first', () => {
    expect(storefrontVisibility(product('draft', { a: null }, ['a']))).toBe(
      'draft',
    );
  });

  it('does not count the price of a variant that is not sold', () => {
    expect(
      storefrontVisibility(product('active', { a: '1000', b: null }, ['b'])),
    ).toBe('unpriced');
  });
});
