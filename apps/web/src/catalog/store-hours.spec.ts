import { describe, expect, it } from 'vitest';
import { hoursSpans } from './store-hours';

const day = (weekday: number, opensAt = '08:00', closesAt = '21:00') => ({
  weekday,
  opensAt,
  closesAt,
});

describe('hoursSpans', () => {
  it('joins equal neighbours, whatever their order', () => {
    expect(
      hoursSpans([day(7, '09:00', '20:00'), day(2), day(1), day(3)]),
    ).toEqual([
      { from: 1, to: 3, opensAt: '08:00', closesAt: '21:00' },
      { from: 7, to: 7, opensAt: '09:00', closesAt: '20:00' },
    ]);
  });

  it('breaks at a closed day and at other hours', () => {
    expect(
      hoursSpans([day(1), day(3), day(4, '08:00', '20:00')]).map((s) => [
        s.from,
        s.to,
      ]),
    ).toEqual([
      [1, 1],
      [3, 3],
      [4, 4],
    ]);
  });

  it('keeps two shifts of one day apart', () => {
    expect(
      hoursSpans([day(1, '08:00', '12:00'), day(1, '13:00', '18:00')]),
    ).toHaveLength(2);
  });

  it('is empty without hours', () => {
    expect(hoursSpans([])).toEqual([]);
  });
});
