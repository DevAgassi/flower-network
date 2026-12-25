import { describe, expect, it } from 'vitest';
import {
  type ChartSeries,
  chartColor,
  hasFigures,
  shortenLabel,
} from '#/components/charts/chart';
import { moneyCoordinate, moneyRow } from './charts';

describe('moneyCoordinate', () => {
  it('turns minor units into major units of the currency', () => {
    expect(moneyCoordinate('123456', 2)).toBe(1234.56);
    expect(moneyCoordinate('7', 0)).toBe(7);
    expect(moneyCoordinate('1500', 3)).toBe(1.5);
  });

  it('keeps the sign of a negative margin, also below one unit', () => {
    expect(moneyCoordinate('-5', 2)).toBe(-0.05);
  });
});

describe('moneyRow', () => {
  it('draws the coordinate and writes the original amount', () => {
    const row = moneyRow(
      'store',
      'Obolon',
      { margin: '-9007199254740993' },
      { fractionDigits: 2, format: (amount) => `exact ${amount}` },
    );
    expect(row.values.margin).toBe(Number('-90071992547409.93'));
    expect(row.texts.margin).toBe('exact -9007199254740993');
  });
});

describe('hasFigures', () => {
  const series: ChartSeries[] = [{ key: 'a', label: 'A', color: 'red' }];
  const row = (values: Record<string, number | null>) => ({
    id: '1',
    label: '1',
    values,
    texts: {},
  });

  it('is false for zeros, gaps and no rows', () => {
    expect(hasFigures([], series)).toBe(false);
    expect(hasFigures([row({ a: 0 }), row({ a: null })], series)).toBe(false);
  });

  it('is true for a negative figure and ignores other series', () => {
    expect(hasFigures([row({ a: -1 })], series)).toBe(true);
    expect(hasFigures([row({ a: 0, b: 5 })], series)).toBe(false);
  });
});

describe('shortenLabel', () => {
  it('keeps the end, where the variants of one product differ', () => {
    const name = 'Peony Duchesse de Nemours · PEONY-DUCHESSE-DE-NEMOURS';
    const red = shortenLabel(`${name}-RED`);
    expect(red).toHaveLength(34);
    expect(red).not.toBe(shortenLabel(`${name}-PINK`));
    expect(shortenLabel('Rose')).toBe('Rose');
  });
});

describe('chartColor', () => {
  it('starts again after the last colour', () => {
    expect(chartColor(5)).toBe(chartColor(0));
  });
});
