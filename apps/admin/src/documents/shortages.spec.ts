import { describe, expect, it } from 'vitest';
import { nameShortages } from './shortages';

describe('nameShortages', () => {
  const lines = [
    { variantId: 'abcdef123456', sku: 'ROSE-60', productName: 'Red rose' },
  ];

  it('names a shortage from the document lines', () => {
    expect(
      nameShortages(
        [{ variantId: 'abcdef123456', available: 12, requested: 50 }],
        lines,
      ),
    ).toEqual([
      {
        key: 'abcdef123456',
        name: 'Red rose',
        sku: 'ROSE-60',
        id: 'abcdef12',
        available: 12,
        requested: 50,
      },
    ]);
  });

  it('falls back to the id prefix for an unknown variant', () => {
    const [line] = nameShortages(
      [{ variantId: 'ffffffff-0000', available: 0, requested: 1 }],
      lines,
    );
    expect(line).toMatchObject({ name: null, sku: null, id: 'ffffffff' });
  });
});
