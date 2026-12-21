import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addSums,
  averageAge,
  eachDate,
  emptySums,
  resolvePeriod,
  toFigures,
} from './dashboard-figures.js';

describe('dashboard period', () => {
  it('defaults to the 30 days ending today', () => {
    expect(resolvePeriod({}, '2026-12-21')).toEqual({
      from: '2026-11-22',
      to: '2026-12-21',
    });
  });

  it('counts back from an explicit `to`', () => {
    expect(resolvePeriod({ to: '2026-03-01' }, '2026-12-21')).toEqual({
      from: '2026-01-31',
      to: '2026-03-01',
    });
  });

  it('accepts one day and 366 days', () => {
    expect(
      resolvePeriod({ from: '2026-12-21', to: '2026-12-21' }, '2026-12-21'),
    ).toEqual({ from: '2026-12-21', to: '2026-12-21' });
    expect(
      resolvePeriod({ from: '2024-01-01', to: '2024-12-31' }, '2026-12-21'),
    ).toEqual({ from: '2024-01-01', to: '2024-12-31' });
  });

  it('rejects `from` after `to` and a period over 366 days', () => {
    expect(() =>
      resolvePeriod({ from: '2026-12-22', to: '2026-12-21' }, '2026-12-21'),
    ).toThrow(BadRequestException);
    expect(() => resolvePeriod({ from: '2026-12-22' }, '2026-12-21')).toThrow(
      BadRequestException,
    );
    expect(() =>
      resolvePeriod({ from: '2025-01-01', to: '2026-01-02' }, '2026-12-21'),
    ).toThrow(BadRequestException);
  });

  it('rejects dates PostgreSQL cannot hold or no network has', () => {
    for (const query of [
      { to: '9999-12-31' },
      { from: '0000-01-01', to: '0000-12-31' },
      { from: '1999-12-31', to: '2000-01-01' },
      { from: '2099-12-31', to: '2100-01-01' },
    ]) {
      expect(() => resolvePeriod(query, '2026-12-21')).toThrow(
        BadRequestException,
      );
    }
    expect(
      resolvePeriod({ from: '2000-01-01', to: '2000-01-01' }, '2026-12-21'),
    ).toEqual({ from: '2000-01-01', to: '2000-01-01' });
  });

  it('walks dates across month ends, leap days and DST changes', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(eachDate('2026-03-28', '2026-03-31')).toEqual([
      '2026-03-28',
      '2026-03-29',
      '2026-03-30',
      '2026-03-31',
    ]);
    expect(eachDate('2026-01-02', '2026-01-01')).toEqual([]);
  });
});

describe('dashboard figures', () => {
  it('derives net revenue, cost of sales and margin', () => {
    const sums = emptySums();
    addSums(sums, {
      ordersCount: 3n,
      itemsQty: 7n,
      goodsRevenue: 100_000n,
      shippingRevenue: 5_000n,
      cost: 40_000n,
    });
    addSums(sums, {
      returnsCount: 1n,
      returnedValue: 10_000n,
      returnedCost: 4_000n,
    });
    addSums(sums, { wasteQty: 2n, wasteCost: 1_500n });
    expect(toFigures(sums)).toEqual({
      ordersCount: 3,
      itemsQty: 7,
      goodsRevenue: '100000',
      shippingRevenue: '5000',
      cost: '40000',
      returnsCount: 1,
      returnedValue: '10000',
      returnedCost: '4000',
      wasteQty: 2,
      wasteCost: '1500',
      netRevenue: '90000',
      costOfSales: '36000',
      margin: '54000',
    });
  });

  it('keeps amounts beyond 2^53 exact and allows a negative margin', () => {
    const sums = emptySums();
    addSums(sums, { goodsRevenue: 9_007_199_254_740_993n, cost: 1n });
    addSums(sums, { returnedValue: 9_007_199_254_740_993n });
    const figures = toFigures(sums);
    expect(figures.goodsRevenue).toBe('9007199254740993');
    expect(figures.netRevenue).toBe('0');
    expect(figures.margin).toBe('-1');
  });

  it('rounds the average age half up to one decimal', () => {
    expect(averageAge(0n, 0n)).toBe(0);
    expect(averageAge(10n, 4n)).toBe(2.5);
    expect(averageAge(1n, 3n)).toBe(0.3);
    expect(averageAge(1n, 20n)).toBe(0.1);
    expect(averageAge(1n, 21n)).toBe(0);
  });
});
