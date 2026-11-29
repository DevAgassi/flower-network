import { BadRequestException } from '@nestjs/common';
import { assertValidComposition } from './composition.js';

const c = (variantId: string, qty = 1) => ({ variantId, qty });

describe('assertValidComposition', () => {
  it('accepts none without components and a kit with components', () => {
    expect(() => assertValidComposition('k', 'none', [])).not.toThrow();
    expect(() =>
      assertValidComposition('k', 'stocked', [c('a', 15), c('b')]),
    ).not.toThrow();
    expect(() =>
      assertValidComposition('k', 'made_to_order', [c('a')]),
    ).not.toThrow();
  });

  it('rejects none with components', () => {
    expect(() => assertValidComposition('k', 'none', [c('a')])).toThrow(
      BadRequestException,
    );
  });

  it('rejects a kit without components or with more than 50', () => {
    expect(() => assertValidComposition('k', 'stocked', [])).toThrow(
      BadRequestException,
    );
    const many = Array.from({ length: 51 }, (_, i) => c(`v${i}`));
    expect(() => assertValidComposition('k', 'stocked', many)).toThrow(
      BadRequestException,
    );
    expect(() =>
      assertValidComposition('k', 'stocked', many.slice(0, 50)),
    ).not.toThrow();
  });

  it('rejects duplicates and the kit as its own component', () => {
    expect(() =>
      assertValidComposition('k', 'stocked', [c('a'), c('a', 2)]),
    ).toThrow(BadRequestException);
    expect(() =>
      assertValidComposition('k', 'stocked', [c('a'), c('k')]),
    ).toThrow(BadRequestException);
  });
});
