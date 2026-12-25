import { describe, expect, it } from 'vitest';
import {
  displayValue,
  elapsed,
  hasMeasurements,
  metricRows,
  needsDate,
} from './metrics';

const text = {
  time: (iso: string) => iso.slice(11, 16),
  value: (value: number) => `~${value}`,
};

describe('displayValue', () => {
  it('turns seconds into milliseconds and bytes into megabytes', () => {
    expect(displayValue('seconds', 0.25)).toBe(250);
    expect(displayValue('bytes', 150_000_000)).toBe(150);
  });

  it('keeps the other units', () => {
    expect(displayValue('ratio', 0.05)).toBe(0.05);
    expect(displayValue('count', 3)).toBe(3);
    expect(displayValue('per_second', 1.5)).toBe(1.5);
  });
});

describe('metricRows', () => {
  const times = ['2026-12-25T10:00:00.000Z', '2026-12-25T10:01:00.000Z'];

  it('puts the series of one moment into one row', () => {
    const rows = metricRows(
      times,
      {
        unit: 'seconds',
        series: [
          { id: 'p50', values: [0.01, 0.02] },
          { id: 'p95', values: [0.1, 0.2] },
        ],
      },
      text,
    );
    expect(rows[1]).toEqual({
      id: times[1],
      label: '10:01',
      values: { p50: 20, p95: 200 },
      texts: { p50: '~20', p95: '~200' },
    });
  });

  it('keeps a gap a gap and a zero a zero', () => {
    const rows = metricRows(
      times,
      { unit: 'count', series: [{ id: 'pending', values: [null, 0] }] },
      text,
    );
    expect(rows[0]).toMatchObject({ values: { pending: null }, texts: {} });
    expect(rows[1]).toMatchObject({
      values: { pending: 0 },
      texts: { pending: '~0' },
    });
  });
});

describe('hasMeasurements', () => {
  it('counts a zero, but not a gap', () => {
    expect(
      hasMeasurements({ series: [{ id: 'total', values: [null, 0] }] }),
    ).toBe(true);
    expect(
      hasMeasurements({ series: [{ id: 'total', values: [null, null] }] }),
    ).toBe(false);
    expect(hasMeasurements({ series: [] })).toBe(false);
  });
});

describe('elapsed', () => {
  const now = Date.parse('2026-12-25T12:30:40Z');

  it('splits the time into days, hours and minutes', () => {
    expect(elapsed('2026-12-23T10:15:00Z', now)).toEqual({
      days: 2,
      hours: 2,
      minutes: 15,
    });
  });

  it('is never negative when the clocks differ', () => {
    expect(elapsed('2026-12-25T12:31:00Z', now)).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
    });
  });
});

describe('needsDate', () => {
  it('adds the date to periods that cross midnight as a rule', () => {
    expect(needsDate('1h')).toBe(false);
    expect(needsDate('6h')).toBe(false);
    expect(needsDate('24h')).toBe(true);
    expect(needsDate('7d')).toBe(true);
  });
});
