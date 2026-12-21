import { describe, expect, it } from 'vitest';
import { addDays, isPreset, marginPercent, presetPeriod } from './period';

describe('addDays', () => {
  it('crosses month and year ends and leap days', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('presetPeriod', () => {
  it('counts back from today, both ends included', () => {
    expect(presetPeriod('today', '2026-06-15')).toEqual({
      from: '2026-06-15',
      to: '2026-06-15',
    });
    expect(presetPeriod('last7', '2026-06-15')).toEqual({
      from: '2026-06-09',
      to: '2026-06-15',
    });
    expect(presetPeriod('last30', '2026-03-10')).toEqual({
      from: '2026-02-09',
      to: '2026-03-10',
    });
  });

  it('starts this month on the 1st', () => {
    expect(presetPeriod('thisMonth', '2026-06-15')).toEqual({
      from: '2026-06-01',
      to: '2026-06-15',
    });
  });

  it('recognises the active preset', () => {
    const period = { from: '2026-06-09', to: '2026-06-15' };
    expect(isPreset('last7', period, '2026-06-15')).toBe(true);
    expect(isPreset('last30', period, '2026-06-15')).toBe(false);
  });
});

describe('marginPercent', () => {
  it('rounds to one decimal', () => {
    expect(marginPercent('1', '3')).toBe(33.3);
    expect(marginPercent('2', '3')).toBe(66.7);
    expect(marginPercent('5', '1000')).toBe(0.5);
    expect(marginPercent('100', '100')).toBe(100);
  });

  it('is null without net revenue', () => {
    expect(marginPercent('0', '0')).toBeNull();
    expect(marginPercent('-5', '0')).toBeNull();
  });

  it('keeps the minus of a loss', () => {
    expect(marginPercent('-1', '3')).toBe(-33.3);
    expect(marginPercent('-1', '100000')).toBe(0);
  });

  it('is exact beyond the safe integer range', () => {
    expect(marginPercent('9007199254740993', '18014398509481986')).toBe(50);
  });
});
