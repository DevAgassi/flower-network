import { describe, expect, it } from 'vitest';
import {
  assertValidLines,
  InsufficientStockException,
  lockOrder,
  planMovements,
  stockKey,
  type StockMovementLine,
} from './stock-plan.js';

const L1 = '0190a000-0000-7000-8000-000000000001';
const L2 = '0190a000-0000-7000-8000-000000000002';
const V1 = '0190b000-0000-7000-8000-00000000000a';
const V2 = '0190b000-0000-7000-8000-00000000000b';

const receipt = { type: 'goods_receipt', id: L1 } as const;
const order = { type: 'order', id: L1 } as const;

/** A line; one that adds stock gets a batch unless `batch` is given. */
function line(over: Partial<StockMovementLine>): StockMovementLine {
  const l = { locationId: L1, variantId: V1, type: 'receipt', qty: 1, ...over };
  if (l.qty > 0 && !('batch' in over)) l.batch = { unitCost: 100n };
  return l as StockMovementLine;
}

describe('assertValidLines', () => {
  it('accepts lines matching sign and source', () => {
    expect(() => assertValidLines(receipt, [line({ qty: 5 })])).not.toThrow();
    expect(() =>
      assertValidLines({ type: 'stock_count', id: L1 }, [
        line({ type: 'count_adjustment', qty: -2 }),
        line({ type: 'count_adjustment', qty: 3, variantId: V2 }),
      ]),
    ).not.toThrow();
    expect(() =>
      assertValidLines({ type: 'return', id: L1 }, [
        line({ type: 'write_off', qty: -1 }),
      ]),
    ).not.toThrow();
  });

  it('rejects an empty document', () => {
    expect(() => assertValidLines(receipt, [])).toThrow(/at least one line/);
  });

  it.each([0, 1.5, Number.NaN, 2 ** 31])('rejects quantity %s', (qty) => {
    expect(() => assertValidLines(receipt, [line({ qty })])).toThrow(
      /Invalid quantity/,
    );
  });

  it('rejects a sign that does not fit the type', () => {
    expect(() => assertValidLines(receipt, [line({ qty: -1 })])).toThrow(
      /cannot have quantity/,
    );
    expect(() =>
      assertValidLines(order, [line({ type: 'sale_pos', qty: 1 })]),
    ).toThrow(/cannot have quantity/);
  });

  it('rejects a type from a foreign source', () => {
    expect(() =>
      assertValidLines(order, [line({ type: 'receipt', qty: 1 })]),
    ).toThrow(/cannot come from a order/);
  });
});

describe('assertValidLines: batches', () => {
  it('requires a batch on a line adding stock', () => {
    expect(() =>
      assertValidLines(receipt, [line({ qty: 2, batch: undefined })]),
    ).toThrow(/needs a batch/);
    expect(() =>
      assertValidLines({ type: 'stock_count', id: L1 }, [
        line({ type: 'count_adjustment', qty: 1, batch: undefined }),
      ]),
    ).toThrow(/needs a batch/);
  });

  it('forbids a batch on a line removing stock', () => {
    expect(() =>
      assertValidLines(order, [
        line({ type: 'sale_pos', qty: -1, batch: { unitCost: 1n } }),
      ]),
    ).toThrow(/cannot create a batch/);
  });

  it('forbids naming a batch on a line adding stock', () => {
    expect(() =>
      assertValidLines(receipt, [line({ qty: 1, batchId: 'b1' })]),
    ).toThrow(/cannot name a batch/);
  });

  it('accepts naming a batch on a line removing stock', () => {
    expect(() =>
      assertValidLines({ type: 'write_off', id: L1 }, [
        line({ type: 'write_off', qty: -1, batchId: 'b1' }),
      ]),
    ).not.toThrow();
  });

  it('rejects a negative, non-bigint or too large unit cost', () => {
    for (const unitCost of [-1n, 5 as unknown as bigint, 2n ** 63n]) {
      expect(() =>
        assertValidLines(receipt, [line({ qty: 1, batch: { unitCost } })]),
      ).toThrow(/Invalid unit cost/);
    }
  });

  it('rejects an invalid received date and accepts a zero cost', () => {
    expect(() =>
      assertValidLines(receipt, [
        line({ batch: { unitCost: 1n, receivedAt: new Date('nope') } }),
      ]),
    ).toThrow(/Invalid received date/);
    expect(() =>
      assertValidLines(receipt, [
        line({ batch: { unitCost: 0n, receivedAt: new Date() } }),
      ]),
    ).not.toThrow();
  });
});

describe('assertValidLines: fromLine', () => {
  const transfer = { type: 'stock_transfer', id: L1 } as const;
  const tin = line({ type: 'transfer_in', qty: 3 });
  const loss = (over: Partial<StockMovementLine>) =>
    line({ type: 'transfer_loss', qty: -1, fromLine: 0, ...over });

  it('accepts an earlier adding line of the same key', () => {
    expect(() => assertValidLines(transfer, [tin, loss({})])).not.toThrow();
  });

  it('rejects fromLine on a line adding stock', () => {
    expect(() =>
      assertValidLines(transfer, [
        tin,
        line({ type: 'transfer_in', fromLine: 0 }),
      ]),
    ).toThrow(/cannot use fromLine/);
  });

  it('rejects fromLine together with batchId', () => {
    expect(() =>
      assertValidLines(transfer, [tin, loss({ batchId: 'b1' })]),
    ).toThrow(/both batchId and fromLine/);
  });

  it('rejects a later, removing, foreign-key or missing line', () => {
    const bad = [
      [loss({ fromLine: 1 }), tin],
      [tin, loss({}), loss({ fromLine: 1 })],
      [tin, loss({ variantId: V2 })],
      [tin, loss({ locationId: L2 })],
      [tin, loss({ fromLine: 7 })],
      [tin, loss({ fromLine: 0.5 })],
    ];
    for (const lines of bad) {
      expect(() => assertValidLines(transfer, lines)).toThrow(
        /not an earlier adding line/,
      );
    }
  });
});

describe('lockOrder', () => {
  it('dedupes and sorts by location, then variant, case-insensitively', () => {
    const keys = lockOrder([
      { locationId: L2, variantId: V1 },
      { locationId: L1, variantId: V2.toUpperCase() },
      { locationId: L1, variantId: V1 },
      { locationId: L1.toUpperCase(), variantId: V2 },
    ]);
    expect(keys).toEqual([
      { locationId: L1, variantId: V1 },
      { locationId: L1, variantId: V2 },
      { locationId: L2, variantId: V1 },
    ]);
  });
});

describe('planMovements', () => {
  const k11 = stockKey({ locationId: L1, variantId: V1 });

  it('runs a balance per stock row in line order', () => {
    const { movements, balances } = planMovements(new Map([[k11, 3]]), [
      line({ type: 'sale_pos', qty: -2 }),
      line({ type: 'sale_pos', qty: -1 }),
      line({ locationId: L2, qty: 4 }),
    ]);
    expect(movements.map((m) => m.qtyAfter)).toEqual([1, 0, 4]);
    expect(balances.get(k11)).toBe(0);
    expect(balances.get(stockKey({ locationId: L2, variantId: V1 }))).toBe(4);
  });

  it('treats a missing row as zero', () => {
    const { movements } = planMovements(new Map(), [line({ qty: 2 })]);
    expect(movements[0]?.qtyAfter).toBe(2);
  });

  it('refuses to go below zero, naming every short item once', () => {
    const run = () =>
      planMovements(new Map([[k11, 1]]), [
        line({ type: 'sale_pos', qty: -2 }),
        line({ type: 'sale_pos', qty: -1 }),
        line({ type: 'sale_pos', qty: -1, variantId: V2 }),
      ]);
    expect(run).toThrow(InsufficientStockException);
    try {
      run();
    } catch (e) {
      expect((e as InsufficientStockException).items).toEqual([
        { locationId: L1, variantId: V1, available: 1, requested: 2 },
        { locationId: L1, variantId: V2, available: 0, requested: 1 },
      ]);
    }
  });

  it('checks intermediate balances, not only the final one', () => {
    expect(() =>
      planMovements(new Map(), [
        line({ type: 'count_adjustment', qty: -1 }),
        line({ type: 'count_adjustment', qty: 5 }),
      ]),
    ).toThrow(InsufficientStockException);
  });
});

describe('assertValidLines: costOfLines', () => {
  const source = { type: 'assembly', id: L1 } as const;
  const take = (variantId = V1) =>
    line({ type: 'assembly_consume', qty: -2, variantId });
  const make = (batch: unknown) =>
    line({
      type: 'assembly_produce',
      qty: 1,
      variantId: V2,
      batch: batch as StockMovementLine['batch'],
    });
  const check = (lines: StockMovementLine[]) => () =>
    assertValidLines(source, lines);

  it('accepts earlier removing lines', () => {
    expect(
      check([take(), take(), make({ costOfLines: [0, 1] })]),
    ).not.toThrow();
  });

  it('rejects both unitCost and costOfLines', () => {
    expect(check([take(), make({ unitCost: 1n, costOfLines: [0] })])).toThrow(
      /both/,
    );
  });

  it('rejects an empty list', () => {
    expect(check([take(), make({ costOfLines: [] })])).toThrow(/costOfLines/);
  });

  it('rejects a later or the same index', () => {
    expect(check([take(), make({ costOfLines: [2] })])).toThrow(/costOfLines/);
    expect(check([take(), make({ costOfLines: [1] })])).toThrow(/costOfLines/);
  });

  it('rejects an adding line, duplicates and non-integers', () => {
    expect(
      check([
        line({ type: 'assembly_produce', qty: 1, variantId: V1 }),
        make({ costOfLines: [0] }),
      ]),
    ).toThrow(/costOfLines/);
    expect(check([take(), make({ costOfLines: [0, 0] })])).toThrow(
      /costOfLines/,
    );
    expect(check([take(), make({ costOfLines: [0.5] })])).toThrow(
      /costOfLines/,
    );
  });
});
