import { describe, expect, it } from 'vitest';
import {
  type OpeningHours,
  formToHours,
  hoursToForm,
  validateHours,
} from './hours';

const week: OpeningHours[] = [
  { weekday: 1, opens: '08:30', closes: '21:00' },
  { weekday: 2, opens: '08:30', closes: '21:00' },
  { weekday: 5, opens: '08:30', closes: '21:00' },
  { weekday: 7, opens: '00:00', closes: '24:00' },
];

describe('hoursToForm', () => {
  it('returns seven rows, Monday first, missing days closed', () => {
    const days = hoursToForm(week);
    expect(days.map((day) => day.weekday)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(days.map((day) => day.mode)).toEqual([
      'open',
      'open',
      'closed',
      'closed',
      'open',
      'closed',
      'allDay',
    ]);
    expect(days[0]).toMatchObject({ opens: '08:30', closes: '21:00' });
  });

  it('closes the whole week for no hours', () => {
    expect(hoursToForm([]).every((day) => day.mode === 'closed')).toBe(true);
  });
});

describe('formToHours', () => {
  it('round-trips the API hours', () => {
    expect(formToHours(hoursToForm(week))).toEqual(week);
  });

  it('drops closed days and writes 24 h as 00:00-24:00', () => {
    const days = hoursToForm([]);
    days[2] = { ...days[2], mode: 'allDay' };
    expect(formToHours(days)).toEqual([
      { weekday: 3, opens: '00:00', closes: '24:00' },
    ]);
  });

  it('ignores the times of a closed day', () => {
    expect(formToHours(hoursToForm([]))).toEqual([]);
  });
});

describe('validateHours', () => {
  it('accepts a valid week', () => {
    expect(validateHours(hoursToForm(week))).toEqual([]);
  });

  it('reports opens not earlier than closes', () => {
    const days = hoursToForm(week);
    days[0] = { ...days[0], opens: '21:00', closes: '21:00' };
    days[1] = { ...days[1], opens: '22:00', closes: '08:00' };
    expect(validateHours(days)).toEqual([
      { weekday: 1, problem: 'order' },
      { weekday: 2, problem: 'order' },
    ]);
  });

  it('reports malformed or empty times', () => {
    const days = hoursToForm(week);
    days[0] = { ...days[0], opens: '' };
    days[1] = { ...days[1], closes: '25:00' };
    expect(validateHours(days)).toEqual([
      { weekday: 1, problem: 'format' },
      { weekday: 2, problem: 'format' },
    ]);
  });

  it('shows a 24:00 close as 00:00 and writes it back as 24:00', () => {
    const hours = [{ weekday: 1, opens: '10:00', closes: '24:00' }];
    const days = hoursToForm(hours);
    expect(days[0]).toMatchObject({ mode: 'open', closes: '00:00' });
    expect(validateHours(days)).toEqual([]);
    expect(formToHours(days)).toEqual(hours);
  });

  it('rejects 24:00 typed into the form', () => {
    const days = hoursToForm([]);
    days[0] = { ...days[0], mode: 'open', opens: '10:00', closes: '24:00' };
    expect(validateHours(days)).toEqual([{ weekday: 1, problem: 'format' }]);
  });
});
