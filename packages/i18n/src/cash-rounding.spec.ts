import { describe, expect, it } from 'vitest';
import {
  cashRounding,
  cashRoundingSteps,
  isCashRoundingStep,
  roundCash,
} from './cash-rounding.js';

describe('roundCash', () => {
  it('rounds to 50 kopecks by the NBU rule of 2025-10-01', () => {
    // 1–24 down to 00, 25–49 up to 50, 51–74 down to 50, 75–99 up to 00.
    const cases: [bigint, bigint][] = [
      [12_300n, 12_300n],
      [12_301n, 12_300n],
      [12_324n, 12_300n],
      [12_325n, 12_350n],
      [12_349n, 12_350n],
      [12_350n, 12_350n],
      [12_351n, 12_350n],
      [12_374n, 12_350n],
      [12_375n, 12_400n],
      [12_399n, 12_400n],
    ];
    for (const [amount, due] of cases) {
      expect(roundCash(amount, 50), String(amount)).toBe(due);
    }
  });

  it('rounds to 10 kopecks by the earlier rule', () => {
    expect(roundCash(12_341n, 10)).toBe(12_340n);
    expect(roundCash(12_344n, 10)).toBe(12_340n);
    expect(roundCash(12_345n, 10)).toBe(12_350n);
    expect(roundCash(12_349n, 10)).toBe(12_350n);
  });

  it('rounds half up for an odd step', () => {
    expect(roundCash(102n, 5)).toBe(100n);
    expect(roundCash(103n, 5)).toBe(105n);
  });

  it('may round a small amount down to zero', () => {
    expect(roundCash(24n, 50)).toBe(0n);
    expect(roundCash(0n, 50)).toBe(0n);
  });

  it('leaves the amount without a step', () => {
    expect(roundCash(12_345n, null)).toBe(12_345n);
  });

  it('refuses a negative amount and a bad step', () => {
    expect(() => roundCash(-1n, 50)).toThrow(RangeError);
    expect(() => roundCash(100n, 1)).toThrow(RangeError);
    expect(() => roundCash(100n, 0)).toThrow(RangeError);
    expect(() => roundCash(100n, 2.5)).toThrow(RangeError);
  });
});

describe('cashRounding', () => {
  it('is the signed difference to the amount', () => {
    expect(cashRounding(12_345n, 50)).toBe(5n);
    expect(cashRounding(12_320n, 50)).toBe(-20n);
    expect(cashRounding(12_350n, 50)).toBe(0n);
    expect(cashRounding(12_345n, null)).toBe(0n);
  });
});

describe('cashRoundingSteps', () => {
  it('lists the divisors of one major unit', () => {
    expect(cashRoundingSteps('UAH')).toEqual([2, 4, 5, 10, 20, 25, 50, 100]);
    expect(cashRoundingSteps('JPY')).toEqual([]);
  });

  it('checks a step against the currency', () => {
    expect(isCashRoundingStep(50, 'UAH')).toBe(true);
    expect(isCashRoundingStep(10, 'UAH')).toBe(true);
    expect(isCashRoundingStep(30, 'UAH')).toBe(false);
    expect(isCashRoundingStep(1, 'UAH')).toBe(false);
    expect(isCashRoundingStep(50, 'JPY')).toBe(false);
    expect(isCashRoundingStep(500, 'KWD')).toBe(true);
  });
});
