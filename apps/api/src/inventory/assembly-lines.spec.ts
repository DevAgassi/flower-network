import { describe, expect, it } from 'vitest';
import {
  assemblyLedgerLines,
  assemblyNumber,
  sharesCost,
} from './assembly-lines.js';

const L = '0190a000-0000-7000-8000-000000000001';
const KIT1 = '0190b000-0000-7000-8000-0000000000a1';
const KIT2 = '0190b000-0000-7000-8000-0000000000a2';
const ROSE = '0190b000-0000-7000-8000-0000000000b1';
const WRAP = '0190b000-0000-7000-8000-0000000000b2';
const FERN = '0190b000-0000-7000-8000-0000000000b3';

const recipes = new Map([
  [
    KIT1,
    [
      { variantId: ROSE, qty: 15 },
      { variantId: WRAP, qty: 1 },
    ],
  ],
  [
    KIT2,
    [
      { variantId: ROSE, qty: 5 },
      { variantId: FERN, qty: 3 },
    ],
  ],
]);

describe('assemblyLedgerLines', () => {
  it('lays out consume lines per component, then the produce line, per kit', () => {
    const { lines, layout } = assemblyLedgerLines(
      L,
      [
        { variantId: KIT1, qty: 4 },
        { variantId: KIT2, qty: 2 },
      ],
      recipes,
    );
    expect(layout).toEqual([
      { components: [0, 1], produce: 2 },
      { components: [3, 4], produce: 5 },
    ]);
    expect(
      lines.map((l) => [l.type, l.variantId, l.qty, l.locationId]),
    ).toEqual([
      ['assembly_consume', ROSE, -60, L],
      ['assembly_consume', WRAP, -4, L],
      ['assembly_produce', KIT1, 4, L],
      ['assembly_consume', ROSE, -10, L],
      ['assembly_consume', FERN, -6, L],
      ['assembly_produce', KIT2, 2, L],
    ]);
    expect(lines[2].batch).toEqual({ costOfLines: [0, 1] });
    expect(lines[5].batch).toEqual({ costOfLines: [3, 4] });
  });

  it('throws for a kit without a recipe', () => {
    expect(() =>
      assemblyLedgerLines(L, [{ variantId: KIT1, qty: 1 }], new Map()),
    ).toThrow(/No recipe/);
    expect(() =>
      assemblyLedgerLines(
        L,
        [{ variantId: KIT1, qty: 1 }],
        new Map([[KIT1, []]]),
      ),
    ).toThrow(/No recipe/);
  });
});

describe('sharesCost', () => {
  it('sums qty times unit cost', () => {
    const share = (qty: number, unitCost: bigint) => ({
      batchId: 'b',
      qty,
      receivedAt: new Date(),
      unitCost,
    });
    expect(sharesCost([share(2, 100n), share(3, 250n)])).toBe(950n);
    expect(sharesCost([])).toBe(0n);
  });
});

describe('assemblyNumber', () => {
  it('prefixes AS-', () => {
    expect(assemblyNumber(12)).toBe('AS-12');
  });
});
