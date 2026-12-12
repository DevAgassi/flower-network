import { describe, expect, it } from 'vitest';
import type { SaleComponent } from '../inventory/sale-basis.js';
import {
  findReturnProblems,
  formatReturnNumber,
  hasSaleBasis,
  isFullyReturned,
  isRestockable,
  planReturnMovements,
  returnableQty,
  type ReturnOrderLine,
} from './return-plan.js';

const jan = new Date('2026-01-10T08:00:00Z');

const vase: ReturnOrderLine = {
  id: 'vase',
  qty: 2,
  kind: 'variant',
  variantId: 'v-vase',
};
const kit: ReturnOrderLine = {
  id: 'kit',
  qty: 2,
  kind: 'variant',
  variantId: 'v-kit',
};
const custom: ReturnOrderLine = {
  id: 'custom',
  qty: 1,
  kind: 'custom_bouquet',
  variantId: null,
};
const lines = [vase, kit, custom];

const basis = new Map<string, SaleComponent[]>([
  ['vase', [{ variantId: 'v-vase', qty: 2, unitCost: 500n, receivedAt: jan }]],
  [
    'kit',
    [
      { variantId: 'v-rose', qty: 6, unitCost: 100n, receivedAt: jan },
      { variantId: 'v-fern', qty: 2, unitCost: 30n, receivedAt: jan },
    ],
  ],
  [
    'custom',
    [{ variantId: 'v-tulip', qty: 5, unitCost: 40n, receivedAt: jan }],
  ],
]);

describe('return plan', () => {
  it('formats the number', () => {
    expect(formatReturnNumber(12)).toBe('RA-12');
  });

  it('subtracts other returns from the open quantity, never below 0', () => {
    const open = returnableQty(lines, [
      { orderItemId: 'vase', qty: 1 },
      { orderItemId: 'kit', qty: 5 },
      { orderItemId: 'unknown', qty: 1 },
    ]);
    expect(open.get('vase')).toBe(1);
    expect(open.get('kit')).toBe(0);
    expect(open.get('custom')).toBe(1);
  });

  it('restocks only a variant line that consumed its own variant', () => {
    expect(isRestockable(vase, basis.get('vase'))).toBe(true);
    expect(isRestockable(kit, basis.get('kit'))).toBe(false);
    expect(isRestockable(custom, basis.get('custom'))).toBe(false);
    expect(isRestockable(vase, undefined)).toBe(false);
  });

  it('reports unknown lines, restock of a kit and quantities over the open rest', () => {
    const problems = findReturnProblems(
      lines,
      basis,
      [{ orderItemId: 'vase', qty: 1 }],
      [
        { orderItemId: 'vase', qty: 1, decision: 'restock' },
        { orderItemId: 'vase', qty: 1, decision: 'write_off' },
        { orderItemId: 'kit', qty: 1, decision: 'restock' },
        { orderItemId: 'nope', qty: 1, decision: 'write_off' },
      ],
    );
    expect(problems.unknownLines).toEqual(['nope']);
    expect(problems.notRestockable).toEqual(['kit']);
    expect(problems.exceeded).toEqual([
      { orderItemId: 'vase', requested: 2, returnable: 1 },
    ]);
  });

  it('finds no problems in a valid return', () => {
    expect(
      findReturnProblems(
        lines,
        basis,
        [],
        [
          { orderItemId: 'vase', qty: 2, decision: 'restock' },
          { orderItemId: 'kit', qty: 2, decision: 'write_off' },
          { orderItemId: 'custom', qty: 1, decision: 'not_returned' },
        ],
      ),
    ).toEqual({
      unknownLines: [],
      notRestockable: [],
      withoutSaleBasis: [],
      exceeded: [],
    });
  });

  it('refuses lines whose sale left no usable basis, except not_returned', () => {
    const broken = new Map<string, SaleComponent[]>([
      [
        'kit',
        [{ variantId: 'v-rose', qty: 5, unitCost: 100n, receivedAt: jan }],
      ],
    ]);
    const problems = findReturnProblems(
      lines,
      broken,
      [],
      [
        { orderItemId: 'vase', qty: 1, decision: 'restock' },
        { orderItemId: 'kit', qty: 1, decision: 'write_off' },
        { orderItemId: 'custom', qty: 1, decision: 'not_returned' },
      ],
    );
    expect(problems.withoutSaleBasis).toEqual(['vase', 'kit']);
    expect(problems.notRestockable).toEqual([]);
    expect(hasSaleBasis(kit, broken.get('kit'))).toBe(false);
    expect(hasSaleBasis(kit, basis.get('kit'))).toBe(true);
  });

  it('plans return lines, write-offs from the returned batch and item costs', () => {
    const plan = planReturnMovements(
      'loc',
      lines,
      basis,
      [
        { id: 'i1', orderItemId: 'vase', qty: 1, decision: 'restock' },
        { id: 'i2', orderItemId: 'kit', qty: 1, decision: 'write_off' },
        { id: 'i3', orderItemId: 'custom', qty: 1, decision: 'not_returned' },
      ],
      'quality',
    );
    expect(plan.movements).toEqual([
      {
        locationId: 'loc',
        variantId: 'v-vase',
        type: 'return',
        qty: 1,
        reason: 'quality',
        batch: { unitCost: 500n, receivedAt: jan },
      },
      {
        locationId: 'loc',
        variantId: 'v-rose',
        type: 'return',
        qty: 3,
        reason: 'quality',
        batch: { unitCost: 100n, receivedAt: jan },
      },
      {
        locationId: 'loc',
        variantId: 'v-rose',
        type: 'write_off',
        qty: -3,
        reason: 'quality',
        fromLine: 1,
      },
      {
        locationId: 'loc',
        variantId: 'v-fern',
        type: 'return',
        qty: 1,
        reason: 'quality',
        batch: { unitCost: 30n, receivedAt: jan },
      },
      {
        locationId: 'loc',
        variantId: 'v-fern',
        type: 'write_off',
        qty: -1,
        reason: 'quality',
        fromLine: 3,
      },
    ]);
    expect(plan.costs).toEqual(
      new Map([
        ['i1', 500n],
        ['i2', 330n],
        ['i3', null],
      ]),
    );
  });

  it('plans no movements when nothing comes back', () => {
    const plan = planReturnMovements(
      'loc',
      lines,
      basis,
      [{ id: 'i', orderItemId: 'vase', qty: 2, decision: 'not_returned' }],
      'other',
    );
    expect(plan.movements).toEqual([]);
  });

  it('throws on a restock of a kit or a line without a sale basis', () => {
    expect(() =>
      planReturnMovements(
        'loc',
        lines,
        basis,
        [{ id: 'i', orderItemId: 'kit', qty: 1, decision: 'restock' }],
        'other',
      ),
    ).toThrow(/cannot be restocked/);
    expect(() =>
      planReturnMovements(
        'loc',
        lines,
        new Map(),
        [{ id: 'i', orderItemId: 'vase', qty: 1, decision: 'write_off' }],
        'other',
      ),
    ).toThrow(/No sale basis/);
  });

  it('counts only pieces that came back towards a full return', () => {
    const all = [
      { orderItemId: 'vase', qty: 2, decision: 'restock' as const },
      { orderItemId: 'kit', qty: 1, decision: 'write_off' as const },
      { orderItemId: 'kit', qty: 1, decision: 'restock' as const },
    ];
    expect(
      isFullyReturned(lines, [
        ...all,
        { orderItemId: 'custom', qty: 1, decision: 'not_returned' },
      ]),
    ).toBe(false);
    expect(
      isFullyReturned(lines, [
        ...all,
        { orderItemId: 'custom', qty: 1, decision: 'write_off' },
      ]),
    ).toBe(true);
    expect(isFullyReturned([], [])).toBe(false);
  });
});
