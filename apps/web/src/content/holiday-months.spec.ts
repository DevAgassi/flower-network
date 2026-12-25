import { describe, expect, it } from 'vitest';
import { byMonth } from './holiday-months';

describe('byMonth', () => {
  it('puts holidays under their months and writes the days in the language', () => {
    const months = byMonth(
      [
        { date: '2026-12-25', name: 'a' },
        { date: '2027-03-08', name: 'b' },
        { date: '2027-03-31', name: 'c' },
      ],
      'en-GB',
    );
    expect(months.map(({ id, name }) => [id, name])).toEqual([
      ['2026-12', 'December 2026'],
      ['2027-03', 'March 2027'],
    ]);
    expect(months[0].holidays[0].dayText).toBe('Friday 25 December');
    expect(months[1].holidays.map(({ name }) => name)).toEqual(['b', 'c']);
  });

  it('keeps the same month of two years apart and starts a name with a capital', () => {
    const months = byMonth(
      [{ date: '2026-12-31' }, { date: '2027-12-06' }],
      'uk',
    );
    expect(months.map(({ id }) => id)).toEqual(['2026-12', '2027-12']);
    expect(months[0].name).toMatch(/^Грудень/);
  });
});
