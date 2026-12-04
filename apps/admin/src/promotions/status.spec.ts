import { describe, expect, it } from 'vitest';
import { promotionStatus } from './status';

const now = new Date('2030-06-01T12:00:00.000Z');
const base = {
  active: true,
  startsAt: null,
  expiresAt: null,
  usageLimit: null,
  usageCount: 0,
};

describe('promotionStatus', () => {
  it('is running without limits', () => {
    expect(promotionStatus(base, now)).toBe('running');
  });

  it('is inactive when switched off, whatever else is true', () => {
    expect(
      promotionStatus(
        { ...base, active: false, expiresAt: '2020-01-01T00:00:00.000Z' },
        now,
      ),
    ).toBe('inactive');
  });

  it('is scheduled before it starts and running at the start', () => {
    expect(
      promotionStatus({ ...base, startsAt: '2030-06-02T00:00:00.000Z' }, now),
    ).toBe('scheduled');
    expect(promotionStatus({ ...base, startsAt: now.toISOString() }, now)).toBe(
      'running',
    );
  });

  it('is expired from the expiry moment on', () => {
    expect(
      promotionStatus({ ...base, expiresAt: '2030-06-01T11:59:59.000Z' }, now),
    ).toBe('expired');
    expect(
      promotionStatus({ ...base, expiresAt: now.toISOString() }, now),
    ).toBe('expired');
    expect(
      promotionStatus({ ...base, expiresAt: '2030-06-01T12:00:01.000Z' }, now),
    ).toBe('running');
  });

  it('is used up when the usage reaches the limit', () => {
    expect(
      promotionStatus({ ...base, usageLimit: 5, usageCount: 4 }, now),
    ).toBe('running');
    expect(
      promotionStatus({ ...base, usageLimit: 5, usageCount: 5 }, now),
    ).toBe('usedUp');
  });

  it('prefers expired over used up', () => {
    expect(
      promotionStatus(
        {
          ...base,
          expiresAt: '2030-01-01T00:00:00.000Z',
          usageLimit: 1,
          usageCount: 1,
        },
        now,
      ),
    ).toBe('expired');
  });
});
