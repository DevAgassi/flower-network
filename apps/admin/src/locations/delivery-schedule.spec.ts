import { describe, expect, it } from 'vitest';
import {
  emptyWindow,
  formToSchedule,
  scheduleToForm,
  type WindowForm,
} from './delivery-schedule';

const row = (
  weekday: number,
  startsAt: string,
  endsAt: string,
  capacity = '4',
): WindowForm => ({ ...emptyWindow(weekday), startsAt, endsAt, capacity });

describe('formToSchedule', () => {
  it('builds the request ordered by weekday then start', () => {
    const result = formToSchedule([
      row(2, '12:00', '14:00'),
      row(1, '14:00', '16:00', '3'),
      row(1, '10:00', '12:00'),
    ]);
    expect(result).toEqual({
      ok: true,
      windows: [
        { weekday: 1, startsAt: '10:00', endsAt: '12:00', capacity: 4 },
        { weekday: 1, startsAt: '14:00', endsAt: '16:00', capacity: 3 },
        { weekday: 2, startsAt: '12:00', endsAt: '14:00', capacity: 4 },
      ],
    });
  });

  it('reports bad times, order, capacity and overlap per row', () => {
    const bad = row(1, '9', '12:00');
    const reversed = row(1, '14:00', '12:00');
    const zero = row(1, '15:00', '16:00', '0');
    const a = row(3, '10:00', '12:00');
    const b = row(3, '11:00', '13:00');
    const result = formToSchedule([bad, reversed, zero, a, b]);
    expect(result).toEqual({
      ok: false,
      problems: [
        { key: bad.key, problem: 'time' },
        { key: reversed.key, problem: 'order' },
        { key: zero.key, problem: 'capacity' },
        { key: b.key, problem: 'overlap' },
      ],
    });
  });

  it('round-trips the server windows', () => {
    const form = scheduleToForm([
      { id: 'x', weekday: 7, startsAt: '11:00', endsAt: '14:00', capacity: 3 },
    ]);
    expect(formToSchedule(form)).toEqual({
      ok: true,
      windows: [
        { weekday: 7, startsAt: '11:00', endsAt: '14:00', capacity: 3 },
      ],
    });
  });
});
