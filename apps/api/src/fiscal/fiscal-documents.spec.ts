import { describe, expect, it } from 'vitest';
import { withItemLine } from './fiscal-documents.service.js';
import {
  type ReceiptLineSource,
  allocateReceiptLines,
} from './receipt-lines.js';

const item: ReceiptLineSource = {
  kind: 'item',
  name: 'Rose',
  sku: 'R1',
  quantity: 2,
  numerator: 1000n,
  denominator: 1n,
};
const shipping: ReceiptLineSource = {
  kind: 'shipping',
  name: '',
  sku: null,
  quantity: 1,
  numerator: 500n,
  denominator: 1n,
};

describe('withItemLine', () => {
  it('passes sources with an item through unchanged', () => {
    const sources = [item, shipping];
    expect(withItemLine('R123', sources)).toBe(sources);
  });

  it('adds a zero-value item named by the order number when there is none', () => {
    const result = withItemLine('R123', [shipping]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      kind: 'item',
      name: 'R123',
      numerator: 0n,
    });
    expect(result[1]).toBe(shipping);
  });

  it('gives the whole amount to that item for empty sources', () => {
    const lines = allocateReceiptLines(700n, withItemLine('R123', []));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      kind: 'item',
      name: 'R123',
      amount: 700n,
    });
  });

  it('shares the amount with a positive shipping line in proportion', () => {
    const lines = allocateReceiptLines(500n, withItemLine('R123', [shipping]));
    expect(lines.reduce((total, l) => total + l.amount, 0n)).toBe(500n);
    expect(lines.find((l) => l.kind === 'shipping')!.amount).toBe(500n);
    expect(lines.find((l) => l.kind === 'item')!.amount).toBe(0n);
    const mixed = allocateReceiptLines(
      750n,
      withItemLine('R123', [{ ...shipping, numerator: 250n }]),
    );
    expect(mixed.reduce((total, l) => total + l.amount, 0n)).toBe(750n);
  });
});
