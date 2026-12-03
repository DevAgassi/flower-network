import { describe, expect, it } from 'vitest';
import {
  computeSlots,
  findWindow,
  type ScheduleWindow,
  type SlotRowState,
} from './delivery-slots.js';

const TZ = 'Europe/Kyiv';
// 2026-06-01 is a Monday; Kyiv is UTC+3 in summer.
const MONDAY_MORNING = new Date('2026-06-01T05:00:00Z'); // 08:00 local

const schedule: ScheduleWindow[] = [
  { weekday: 1, startsAt: '12:00:00', endsAt: '14:00:00', capacity: 3 },
  { weekday: 1, startsAt: '10:00:00', endsAt: '12:00:00', capacity: 2 },
  { weekday: 3, startsAt: '10:00', endsAt: '12:00', capacity: 5 },
];

const slots = (rows: SlotRowState[] = [], now = MONDAY_MORNING, days = 3) =>
  computeSlots({ schedule, rows, timeZone: TZ, now, days });

describe('computeSlots', () => {
  it('maps weekdays and orders windows by start', () => {
    const result = slots();
    expect(result.map((s) => s.startsAt.toISOString())).toEqual([
      '2026-06-01T07:00:00.000Z', // Mon 10:00
      '2026-06-01T09:00:00.000Z', // Mon 12:00
      '2026-06-03T07:00:00.000Z', // Wed 10:00 (Tue has none)
    ]);
    expect(result[0]).toMatchObject({
      capacity: 2,
      booked: 0,
      available: true,
    });
    expect(result[0]!.endsAt.toISOString()).toBe('2026-06-01T09:00:00.000Z');
  });

  it('skips windows starting less than 60 minutes ahead', () => {
    // 09:01 local: the 10:00 window is 59 minutes away, 12:00 remains.
    const now = new Date('2026-06-01T06:01:00Z');
    expect(slots([], now).map((s) => s.startsAt.toISOString())).toEqual([
      '2026-06-01T09:00:00.000Z',
      '2026-06-03T07:00:00.000Z',
    ]);
    // Exactly 60 minutes ahead is still listed.
    const exact = new Date('2026-06-01T06:00:00Z');
    expect(slots([], exact)[0]!.startsAt.toISOString()).toBe(
      '2026-06-01T07:00:00.000Z',
    );
  });

  it('applies an override of 0 as closed', () => {
    const row = {
      startsAt: new Date('2026-06-01T07:00:00Z'),
      capacity: 0,
      booked: 0,
    };
    expect(slots([row])[0]).toMatchObject({
      capacity: 0,
      overridden: true,
      available: false,
    });
  });

  it('keeps bookings when the override is below them', () => {
    const row = {
      startsAt: new Date('2026-06-01T07:00:00Z'),
      capacity: 1,
      booked: 2,
    };
    expect(slots([row])[0]).toMatchObject({
      capacity: 1,
      booked: 2,
      available: false,
    });
  });

  it('marks a full slot and a null override as the schedule capacity', () => {
    const full = {
      startsAt: new Date('2026-06-01T07:00:00Z'),
      capacity: null,
      booked: 2,
    };
    expect(slots([full])[0]).toMatchObject({
      capacity: 2,
      overridden: false,
      available: false,
    });
  });

  it('keeps the wall clock across the spring DST switch', () => {
    const sundays: ScheduleWindow[] = [
      { weekday: 7, startsAt: '10:00', endsAt: '12:00', capacity: 1 },
    ];
    const result = computeSlots({
      schedule: sundays,
      rows: [],
      timeZone: TZ,
      now: new Date('2026-03-27T10:00:00Z'),
      days: 5,
    });
    // 2026-03-29: Kyiv switches to UTC+3 at 03:00, so 10:00 is 07:00Z.
    expect(result.map((s) => s.startsAt.toISOString())).toEqual([
      '2026-03-29T07:00:00.000Z',
    ]);
  });
});

describe('findWindow', () => {
  const now = MONDAY_MORNING;

  it('finds a window by its exact start', () => {
    expect(
      findWindow(schedule, TZ, new Date('2026-06-01T09:00:00Z'), now),
    ).toEqual({
      startsAt: new Date('2026-06-01T09:00:00Z'),
      endsAt: new Date('2026-06-01T11:00:00Z'),
      scheduleCapacity: 3,
    });
  });

  it('refuses a start that is not a window', () => {
    expect(
      findWindow(schedule, TZ, new Date('2026-06-01T09:30:00Z'), now),
    ).toBe('unknown');
    expect(
      findWindow(schedule, TZ, new Date('2026-06-02T07:00:00Z'), now),
    ).toBe('unknown');
  });

  it('refuses a start beyond the horizon', () => {
    expect(
      findWindow(schedule, TZ, new Date('2026-06-15T07:00:00Z'), now),
    ).toBe('unknown');
  });

  it('refuses a slot inside the lead time, or a past one', () => {
    const near = new Date('2026-06-01T06:30:00Z');
    expect(
      findWindow(schedule, TZ, new Date('2026-06-01T07:00:00Z'), near),
    ).toBe('too_late');
    expect(
      findWindow(schedule, TZ, new Date('2026-06-01T07:00:00Z'), near, 0),
    ).toMatchObject({ scheduleCapacity: 2 });
    const past = new Date('2026-06-01T08:00:00Z');
    expect(
      findWindow(schedule, TZ, new Date('2026-06-01T07:00:00Z'), past, 0),
    ).toBe('too_late');
  });
});
