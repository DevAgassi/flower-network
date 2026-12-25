import { describe, expect, it } from 'vitest';
import {
  calendarNames,
  daysIn,
  fieldsOf,
  type HolidayRule,
  ruleOf,
} from './holiday-rule';

describe('fieldsOf and ruleOf', () => {
  it.each<HolidayRule>([
    { type: 'fixed', month: 3, day: 8 },
    { type: 'weekday', month: 5, weekday: 7, nth: 2 },
    { type: 'weekday', month: 6, weekday: 1, nth: -1 },
    { type: 'easter', calendar: 'western', offset: -7 },
  ])('keeps the rule %o', (rule) => {
    expect(ruleOf(fieldsOf(rule))).toEqual(rule);
  });

  it.each([
    ['30 February', { month: 2, day: '30' }],
    ['29 February', { month: 2, day: '29' }],
    ['31 April', { month: 4, day: '31' }],
    ['day 0', { day: '0' }],
    ['no day', { day: '' }],
    ['half a day', { day: '1.5' }],
    ['no offset', { type: 'easter' as const, offset: '' }],
    ['a far offset', { type: 'easter' as const, offset: '-71' }],
  ])('has no rule for %s', (_name, fields) => {
    expect(ruleOf({ ...fieldsOf(), ...fields })).toBeNull();
  });
});

describe('daysIn', () => {
  it('counts the days every year has', () => {
    expect([1, 2, 4, 12].map(daysIn)).toEqual([31, 28, 30, 31]);
  });
});

describe('calendarNames', () => {
  it('names months, weekdays and days', () => {
    const names = calendarNames('en');
    expect(names.month(12)).toBe('December');
    expect([1, 7].map(names.weekday)).toEqual(['Monday', 'Sunday']);
    expect(names.day(2, 14)).toBe('February 14');
    expect(names.date('2027-03-08')).toBe('Monday, March 8, 2027');
  });
});
