import { describe, expect, it } from 'vitest';
import { buildSaleBasis } from './sale-basis.js';

const jan = new Date('2026-01-10T08:00:00Z');
const feb = new Date('2026-02-10T08:00:00Z');

describe('buildSaleBasis', () => {
  it('maps a variant line to its own variant at the share cost', () => {
    const basis = buildSaleBasis(
      [{ sourceLineId: 'l1', variantId: 'rose', qty: 5 }],
      [
        {
          variantId: 'rose',
          shares: [
            { batchId: 'a', qty: 2, unitCost: 100n, receivedAt: jan },
            { batchId: 'b', qty: 3, unitCost: 200n, receivedAt: feb },
          ],
        },
      ],
    );
    // (2 * 100 + 3 * 200) / 5 = 160
    expect(basis.get('l1')).toEqual([
      { variantId: 'rose', qty: 5, unitCost: 160n, receivedAt: jan },
    ]);
  });

  it('gives a kit line its components and every line of a variant the same average', () => {
    const basis = buildSaleBasis(
      [
        { sourceLineId: 'kit', variantId: 'rose', qty: 6 },
        { sourceLineId: 'kit', variantId: 'fern', qty: 2 },
        { sourceLineId: 'single', variantId: 'rose', qty: 1 },
      ],
      [
        {
          variantId: 'rose',
          shares: [{ batchId: 'a', qty: 6, unitCost: 100n, receivedAt: feb }],
        },
        {
          variantId: 'fern',
          shares: [{ batchId: 'f', qty: 2, unitCost: 30n, receivedAt: feb }],
        },
        {
          variantId: 'rose',
          shares: [{ batchId: 'b', qty: 1, unitCost: 107n, receivedAt: jan }],
        },
      ],
    );
    // rose: (600 + 107) / 7 = 101, earliest batch jan
    expect(basis.get('kit')).toEqual([
      { variantId: 'rose', qty: 6, unitCost: 101n, receivedAt: jan },
      { variantId: 'fern', qty: 2, unitCost: 30n, receivedAt: feb },
    ]);
    expect(basis.get('single')).toEqual([
      { variantId: 'rose', qty: 1, unitCost: 101n, receivedAt: jan },
    ]);
  });

  it('rounds the average half up', () => {
    const basis = buildSaleBasis(
      [{ sourceLineId: 'l', variantId: 'v', qty: 2 }],
      [
        {
          variantId: 'v',
          shares: [
            { batchId: 'a', qty: 1, unitCost: 10n, receivedAt: jan },
            { batchId: 'b', qty: 1, unitCost: 11n, receivedAt: jan },
          ],
        },
      ],
    );
    expect(basis.get('l')![0]!.unitCost).toBe(11n);
  });

  it('sums two reservation rows of one line and variant', () => {
    const basis = buildSaleBasis(
      [
        { sourceLineId: 'l', variantId: 'v', qty: 2 },
        { sourceLineId: 'l', variantId: 'v', qty: 3 },
      ],
      [
        {
          variantId: 'v',
          shares: [{ batchId: 'a', qty: 5, unitCost: 0n, receivedAt: jan }],
        },
      ],
    );
    expect(basis.get('l')).toEqual([
      { variantId: 'v', qty: 5, unitCost: 0n, receivedAt: jan },
    ]);
  });

  it('throws when a reserved variant has no sale shares', () => {
    expect(() =>
      buildSaleBasis([{ sourceLineId: 'l', variantId: 'v', qty: 1 }], []),
    ).toThrow(/No sale shares/);
  });

  it('returns an empty map for no reservations', () => {
    expect(buildSaleBasis([], []).size).toBe(0);
  });
});
