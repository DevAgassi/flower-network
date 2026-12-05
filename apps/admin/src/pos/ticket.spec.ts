import { describe, expect, it } from 'vitest';
import {
  type PosProductLike,
  type TicketLine,
  addToTicket,
  changeDue,
  changeQty,
  overAvailable,
  removeLine,
  setAvailability,
  ticketTotal,
} from './ticket';

const rose: PosProductLike = {
  variantId: 'v1',
  productName: 'Rose',
  label: ['60 cm'],
  sku: 'ROSE-60',
  unitPrice: '12550',
  availableQty: 3,
};
const ribbon: PosProductLike = {
  ...rose,
  variantId: 'v2',
  productName: 'Ribbon',
  label: [],
  sku: 'RIB',
  unitPrice: '500',
  availableQty: 1,
};

describe('addToTicket', () => {
  it('adds a line, then +1, never above the available quantity', () => {
    let lines = addToTicket([], rose);
    expect(lines).toHaveLength(1);
    lines = addToTicket(lines, rose);
    lines = addToTicket(lines, rose);
    expect(lines[0]?.qty).toBe(3);
    expect(addToTicket(lines, rose)).toBe(lines);
  });

  it('does not add a product with nothing available', () => {
    expect(addToTicket([], { ...rose, availableQty: 0 })).toEqual([]);
  });

  it('caps a line at 1000 pieces', () => {
    const big = { ...rose, availableQty: 5000 };
    let lines = addToTicket([], big);
    lines = changeQty(lines, 'v1', 5000);
    expect(lines[0]?.qty).toBe(1000);
    expect(addToTicket(lines, big)).toBe(lines);
  });

  it('refuses a 101st line', () => {
    let lines: readonly TicketLine[] = [];
    for (let i = 0; i < 100; i++) {
      lines = addToTicket(lines, { ...rose, variantId: `v${i}` });
    }
    expect(lines).toHaveLength(100);
    expect(addToTicket(lines, { ...rose, variantId: 'extra' })).toBe(lines);
  });
});

describe('changeQty and removeLine', () => {
  it('keeps the qty between 1 and the available quantity', () => {
    const lines = addToTicket([], rose);
    expect(changeQty(lines, 'v1', -1)[0]?.qty).toBe(1);
    expect(changeQty(lines, 'v1', 1)[0]?.qty).toBe(2);
    expect(changeQty(lines, 'v1', 10)[0]?.qty).toBe(3);
  });

  it('removes a line', () => {
    const lines = addToTicket(addToTicket([], rose), ribbon);
    expect(removeLine(lines, 'v1').map((l) => l.variantId)).toEqual(['v2']);
  });
});

describe('ticketTotal', () => {
  it('sums unit price × qty in minor units', () => {
    let lines = addToTicket([], rose);
    lines = changeQty(lines, 'v1', 2);
    lines = addToTicket(lines, ribbon);
    expect(ticketTotal(lines)).toBe(12550n * 3n + 500n);
  });

  it('stays exact beyond the safe integer range', () => {
    const lines = addToTicket([], {
      ...rose,
      unitPrice: '9007199254740993',
      availableQty: 2,
    });
    expect(ticketTotal(changeQty(lines, 'v1', 1))).toBe(18014398509481986n);
  });

  it('is zero for an empty ticket', () => {
    expect(ticketTotal([])).toBe(0n);
  });
});

describe('availability', () => {
  it('flags lines above what the store can sell, after availability drops', () => {
    let lines = changeQty(addToTicket([], rose), 'v1', 2);
    lines = setAvailability(lines, new Map([['v1', 1]]));
    expect(overAvailable(lines).map((l) => l.variantId)).toEqual(['v1']);
    lines = changeQty(lines, 'v1', -1);
    expect(overAvailable(lines)).toEqual([]);
  });
});

describe('changeDue', () => {
  it('is empty without input', () => {
    expect(changeDue(1000n, '  ', 'UAH')).toEqual({ status: 'empty' });
  });

  it('computes the change', () => {
    expect(changeDue(12550n, '200', 'UAH')).toEqual({
      status: 'ok',
      change: 7450n,
    });
    expect(changeDue(12550n, '125,50', 'UAH')).toEqual({
      status: 'ok',
      change: 0n,
    });
  });

  it('reports a short amount and invalid text', () => {
    expect(changeDue(12550n, '100', 'UAH')).toEqual({
      status: 'short',
      shortBy: 2550n,
    });
    expect(changeDue(12550n, 'abc', 'UAH')).toEqual({ status: 'invalid' });
    expect(changeDue(12550n, '-5', 'UAH')).toEqual({ status: 'invalid' });
  });
});
