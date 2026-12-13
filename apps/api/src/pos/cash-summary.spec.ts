import { describe, expect, it } from 'vitest';
import { cashDifference, emptyTotals, expectedCash } from './cash-summary.js';

describe('expectedCash', () => {
  it('is opening + cash payments + cash in - cash out - cash refunds, card aside', () => {
    const totals = {
      cashPayments: { count: 1, amount: 300n },
      cardPayments: { count: 1, amount: 200n },
      cashRefunds: { count: 1, amount: 40n },
      cardRefunds: { count: 1, amount: 70n },
      cashIn: 100n,
      cashOut: 150n,
      cashPaymentsRounding: 0n,
      cashRefundsRounding: 0n,
    };
    expect(expectedCash(500n, totals)).toBe(710n);
  });

  it('adds the rounding of cash payments and subtracts the rounding of cash refunds', () => {
    const totals = {
      ...emptyTotals(),
      cashPayments: { count: 1, amount: 12345n },
      cashPaymentsRounding: 5n,
      cashRefunds: { count: 1, amount: 6173n },
      cashRefundsRounding: -23n,
    };
    // 500 + (12345 + 5) - (6173 - 23)
    expect(expectedCash(500n, totals)).toBe(6700n);
  });

  it('is the opening cash for a shift without operations', () => {
    expect(expectedCash(500n, emptyTotals())).toBe(500n);
  });

  it('is not changed by a card refund', () => {
    const totals = {
      ...emptyTotals(),
      cardRefunds: { count: 2, amount: 900n },
    };
    expect(expectedCash(500n, totals)).toBe(500n);
  });
});

describe('cashDifference', () => {
  it('is counted - expected: negative for a shortage', () => {
    expect(cashDifference(740n, 750n)).toBe(-10n);
    expect(cashDifference(760n, 750n)).toBe(10n);
    expect(cashDifference(750n, 750n)).toBe(0n);
  });
});
