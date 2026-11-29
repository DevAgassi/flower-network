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
        isBatch: false,
        receivedAt: null,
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

  describe('batch shortages', () => {
    const batchLines = [
      ...lines,
      {
        variantId: 'abcdef123456',
        sku: 'ROSE-60',
        productName: 'Red rose',
        batchId: 'batch-0001-xyz',
      },
    ];

    it('names a batch from the line that pins it, with the date when known', () => {
      const [line] = nameShortages(
        [{ batchId: 'batch-0001-xyz', available: 3, requested: 5 }],
        batchLines,
        { 'batch-0001-xyz': '2026-11-12T08:00:00.000Z' },
      );
      expect(line).toEqual({
        key: 'batch-0001-xyz',
        name: 'Red rose',
        sku: 'ROSE-60',
        id: 'batch-00',
        isBatch: true,
        receivedAt: '2026-11-12T08:00:00.000Z',
        available: 3,
        requested: 5,
      });
    });

    it('names a batch without the date when it is unknown', () => {
      const [line] = nameShortages(
        [{ batchId: 'batch-0001-xyz', available: 3, requested: 5 }],
        batchLines,
      );
      expect(line).toMatchObject({ name: 'Red rose', receivedAt: null });
    });

    it('does not match a batch against a line without it', () => {
      const [line] = nameShortages(
        [{ batchId: 'other-batch', available: 0, requested: 1 }],
        batchLines,
      );
      expect(line).toMatchObject({ name: null, isBatch: true });
    });
  });
});
