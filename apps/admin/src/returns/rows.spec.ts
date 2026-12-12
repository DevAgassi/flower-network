import { describe, expect, it } from 'vitest';
import {
  type OrderLine,
  buildRows,
  decisionsFor,
  findRowsProblem,
  isRestockable,
  noteRequired,
  parseQty,
  toItems,
} from './rows';

const rose: OrderLine = {
  id: 'a1',
  kind: 'variant',
  productName: 'Rose',
  sku: 'ROSE',
  qty: 5,
  components: [],
};
const kit: OrderLine = {
  id: 'b2',
  kind: 'variant',
  productName: 'Kit',
  sku: 'KIT',
  qty: 2,
  components: [{}],
};
const custom: OrderLine = {
  id: 'c3',
  kind: 'custom_bouquet',
  productName: 'Custom',
  sku: null,
  qty: 1,
  components: [{}],
};

describe('restock rule', () => {
  it('allows restock only for a plain variant', () => {
    expect(isRestockable(rose)).toBe(true);
    expect(isRestockable(kit)).toBe(false);
    expect(isRestockable(custom)).toBe(false);
    expect(decisionsFor(rose)).toEqual([
      'restock',
      'write_off',
      'not_returned',
    ]);
    expect(decisionsFor(kit)).toEqual(['write_off', 'not_returned']);
  });
});

describe('buildRows', () => {
  it('starts with one empty row per line', () => {
    expect(buildRows([rose, kit]).map((r) => [r.orderItemId, r.qty])).toEqual([
      ['a1', '0'],
      ['b2', '0'],
    ]);
  });

  it('takes the saved items, several for a split line', () => {
    const rows = buildRows(
      [rose, kit],
      [
        { orderItemId: 'A1', qty: 2, decision: 'restock' },
        { orderItemId: 'a1', qty: 1, decision: 'write_off' },
      ],
    );
    expect(rows.map((r) => [r.orderItemId, r.qty, r.decision])).toEqual([
      ['a1', '2', 'restock'],
      ['a1', '1', 'write_off'],
      ['b2', '0', 'write_off'],
    ]);
  });
});

describe('findRowsProblem', () => {
  const row = (
    orderItemId: string,
    qty: string,
    decision: 'restock' | 'write_off' | 'not_returned' = 'write_off',
  ) => ({ key: `${orderItemId}/${decision}`, orderItemId, qty, decision });

  it('needs at least one piece', () => {
    expect(findRowsProblem([rose], [row('a1', '0')])).toEqual({
      problem: 'nothing',
    });
  });

  it('refuses text and fractions', () => {
    expect(findRowsProblem([rose], [row('a1', '1.5')])?.problem).toBe(
      'qtyInvalid',
    );
    expect(findRowsProblem([rose], [row('a1', '')])?.problem).toBe(
      'qtyInvalid',
    );
  });

  it('refuses more than was sold, summed over the rows of a line', () => {
    expect(findRowsProblem([rose], [row('a1', '6')])).toEqual({
      problem: 'qtyTooHigh',
      orderItemId: 'a1',
    });
    expect(
      findRowsProblem(
        [rose],
        [row('a1', '3', 'restock'), row('a1', '3', 'write_off')],
      )?.problem,
    ).toBe('qtyTooHigh');
  });

  it('refuses restock of a kit and the same decision twice', () => {
    expect(findRowsProblem([kit], [row('b2', '1', 'restock')])).toEqual({
      problem: 'restockNotAllowed',
      orderItemId: 'b2',
    });
    expect(
      findRowsProblem([rose], [row('a1', '1'), row('a1', '1')])?.problem,
    ).toBe('duplicate');
  });

  it('accepts valid rows', () => {
    expect(
      findRowsProblem([rose, kit], [row('a1', '5', 'restock'), row('b2', '0')]),
    ).toBeNull();
  });
});

describe('toItems', () => {
  it('sends only rows with a quantity', () => {
    expect(
      toItems([
        { key: '1', orderItemId: 'a1', qty: '2', decision: 'restock' },
        { key: '2', orderItemId: 'b2', qty: '0', decision: 'write_off' },
      ]),
    ).toEqual([{ orderItemId: 'a1', qty: 2, decision: 'restock' }]);
  });
});

describe('parseQty and noteRequired', () => {
  it('parses whole numbers from 0', () => {
    expect(parseQty(' 3 ')).toBe(3);
    expect(parseQty('0')).toBe(0);
    expect(parseQty('-1')).toBeNull();
    expect(parseQty('x')).toBeNull();
  });

  it('requires the note for "other" only', () => {
    expect(noteRequired('other')).toBe(true);
    expect(noteRequired('quality')).toBe(false);
  });
});
