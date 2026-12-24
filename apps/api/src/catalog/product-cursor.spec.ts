import {
  parseProductCursor,
  priceCursor,
  PRODUCT_CURSOR,
} from './product-cursor.js';
import { storefrontProductsQuerySchema } from './storefront.contract.js';

const ID = '0190a1b2-0000-7000-8000-00000000000a';

describe('product cursor', () => {
  it('goes there and back', () => {
    expect(parseProductCursor(ID)).toEqual({ id: ID, price: null });
    expect(parseProductCursor(priceCursor(ID, 12500n))).toEqual({
      id: ID,
      price: 12500n,
    });
  });

  it('has one form', () => {
    expect(PRODUCT_CURSOR.test(ID)).toBe(true);
    expect(PRODUCT_CURSOR.test(priceCursor(ID, 1n))).toBe(true);
    for (const bad of [`_${ID}`, `-5_${ID}`, `1_2_${ID}`, '12500', `${ID}_1`]) {
      expect(PRODUCT_CURSOR.test(bad)).toBe(false);
    }
  });

  it('is refused in a list of another order', () => {
    const ok = (query: object) =>
      storefrontProductsQuerySchema.safeParse(query).success;
    expect(ok({ cursor: ID })).toBe(true);
    expect(ok({ cursor: ID, sort: 'price_asc' })).toBe(false);
    expect(ok({ cursor: priceCursor(ID, 5n), sort: 'price_desc' })).toBe(true);
    expect(ok({ cursor: priceCursor(ID, 5n) })).toBe(false);
  });
});
