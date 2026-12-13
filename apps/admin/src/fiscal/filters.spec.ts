import { describe, expect, it } from 'vitest';
import {
  FISCAL_REGISTERS,
  FISCAL_STATES,
  hasFilters,
  pickFilter,
  showsRetryInfo,
  withoutScope,
} from './filters';

describe('pickFilter', () => {
  it('returns a known value and undefined for "all" or an unknown one', () => {
    expect(pickFilter('failed', FISCAL_STATES)).toBe('failed');
    expect(pickFilter('all', FISCAL_STATES)).toBeUndefined();
    expect(pickFilter('nope', FISCAL_STATES)).toBeUndefined();
    expect(pickFilter('online', FISCAL_REGISTERS)).toBe('online');
  });
});

describe('hasFilters', () => {
  it('is false without filters and true with any', () => {
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ state: undefined })).toBe(false);
    expect(hasFilters({ orderId: 'x' })).toBe(true);
    expect(hasFilters({ kind: 'sale' })).toBe(true);
    expect(hasFilters({ register: 'online' })).toBe(true);
    expect(hasFilters({ onlineShiftId: 'x' })).toBe(true);
  });
});

describe('withoutScope', () => {
  it('drops the shift and the order, keeps the rest', () => {
    expect(
      withoutScope({
        cashShiftId: 'a',
        onlineShiftId: 'd',
        register: 'online',
        orderId: 'b',
        state: 'failed',
        locationId: 'c',
      }),
    ).toEqual({
      cashShiftId: undefined,
      onlineShiftId: undefined,
      register: 'online',
      orderId: undefined,
      state: 'failed',
      locationId: 'c',
    });
  });
});

describe('showsRetryInfo', () => {
  it('only for pending documents with attempts or an error', () => {
    expect(
      showsRetryInfo({ state: 'pending', attempts: 0, lastError: null }),
    ).toBe(false);
    expect(
      showsRetryInfo({ state: 'pending', attempts: 2, lastError: null }),
    ).toBe(true);
    expect(
      showsRetryInfo({ state: 'pending', attempts: 0, lastError: 'x' }),
    ).toBe(true);
    expect(
      showsRetryInfo({ state: 'registered', attempts: 3, lastError: 'x' }),
    ).toBe(false);
  });
});
