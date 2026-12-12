import { describe, expect, it } from 'vitest';
import {
  cappedDemand,
  dailyDemand,
  kitDailyDemand,
  kitTypesPerStore,
  KIT_TYPES_DAYS,
  ONLINE_KIT_LINE_SHARE,
  ONLINE_MAX_LINES,
  ONLINE_STOCKED_KIT_SHARE,
  totalKitDaily,
} from './demand.js';
import {
  KIT_CHANCE_PER_LINE,
  MAX_LINES,
  meanQuantity,
  meanQuantityCapped,
} from './sales.js';

const profile = {
  salesPerStoreDay: { min: 6, max: 8 },
  onlineOrdersPerStoreDay: { min: 0, max: 0 },
};
const withOnline = {
  ...profile,
  onlineOrdersPerStoreDay: { min: 2, max: 4 },
};
const rose = {
  id: 'rose',
  popularity: 3,
  group: 'flowers' as const,
  perishable: true,
};
const fern = {
  id: 'fern',
  popularity: 1,
  group: 'greenery' as const,
  perishable: true,
};
const wrap = {
  id: 'wrap',
  popularity: 1,
  group: 'packaging' as const,
  perishable: false,
};

describe('dailyDemand', () => {
  it('splits sales by popularity share and group quantity', () => {
    const d = dailyDemand({
      carried: [rose, fern],
      sellableIds: new Set(['rose', 'fern']),
      kits: [],
      profile,
    });
    const lines = 7 * ((1 + MAX_LINES) / 2) * (1 - KIT_CHANCE_PER_LINE);
    expect(d.get('rose')).toBeCloseTo(lines * 0.75 * meanQuantity('flowers'));
    expect(d.get('fern')).toBeCloseTo(lines * 0.25 * meanQuantity('greenery'));
  });

  it('adds kit sales to components, spread over the kits', () => {
    const kits = [
      { id: 'k1', components: [{ variantId: 'rose', qty: 5 }] },
      { id: 'k2', components: [{ variantId: 'wrap', qty: 1 }] },
    ];
    const d = dailyDemand({
      carried: [rose, wrap],
      sellableIds: new Set(['rose']),
      kits,
      profile,
    });
    const perKit =
      (7 * ((1 + MAX_LINES) / 2) * KIT_CHANCE_PER_LINE * meanQuantity('kit')) /
      2;
    expect(kitDailyDemand(2, profile)).toBeCloseTo(perKit);
    expect(d.get('wrap')).toBeCloseTo(perKit);
    const sales = 7 * ((1 + MAX_LINES) / 2) * (1 - KIT_CHANCE_PER_LINE);
    expect(d.get('rose')).toBeCloseTo(
      sales * meanQuantity('flowers') + 5 * perKit,
    );
  });

  it('adds the plain lines of online orders to the counter demand', () => {
    const d = dailyDemand({
      carried: [rose, fern],
      sellableIds: new Set(['rose', 'fern']),
      kits: [],
      profile: withOnline,
    });
    const counter = 7 * ((1 + MAX_LINES) / 2) * (1 - KIT_CHANCE_PER_LINE);
    const online =
      3 * ((1 + ONLINE_MAX_LINES) / 2) * (1 - ONLINE_KIT_LINE_SHARE);
    expect(d.get('rose')).toBeCloseTo(
      (counter + online) * 0.75 * meanQuantity('flowers'),
    );
  });

  it('gives zero to a carried variant that nothing uses', () => {
    const d = dailyDemand({
      carried: [wrap],
      sellableIds: new Set(),
      kits: [],
      profile,
    });
    expect(d.get('wrap')).toBe(0);
  });
});

describe('cappedDemand', () => {
  it('equals picks x 1 for a slow variant held at level 1', () => {
    expect(cappedDemand(rose, 0.1)).toBeCloseTo(
      0.1 * meanQuantityCapped('flowers', 1),
    );
    expect(cappedDemand(rose, 0.1)).toBeCloseTo(0.1);
  });

  it('is the uncapped mean when the shelf level is high', () => {
    expect(cappedDemand(rose, 20)).toBeCloseTo(20 * meanQuantity('flowers'));
  });

  it('stays between picks x 1 and picks x mean, at a consistent level', () => {
    const d = cappedDemand(rose, 1);
    expect(d).toBeGreaterThan(1);
    expect(d).toBeLessThan(meanQuantity('flowers'));
    const level = Math.ceil(d * 2.5);
    expect(d).toBeCloseTo(meanQuantityCapped('flowers', level), 0);
  });
});

describe('totalKitDaily', () => {
  it('adds the stocked-kit lines of online orders to the counter bouquets', () => {
    const online =
      3 *
      ((1 + ONLINE_MAX_LINES) / 2) *
      ONLINE_KIT_LINE_SHARE *
      ONLINE_STOCKED_KIT_SHARE *
      meanQuantity('kit');
    expect(totalKitDaily(withOnline)).toBeCloseTo(
      totalKitDaily(profile) + online,
    );
  });
});

describe('kitTypesPerStore', () => {
  it('is two days of bouquet sales, between 1 and the kits available', () => {
    const wanted = Math.round(totalKitDaily(profile) * KIT_TYPES_DAYS);
    expect(kitTypesPerStore(100, profile)).toBe(Math.max(1, wanted));
    expect(kitTypesPerStore(1, profile)).toBe(1);
    expect(kitTypesPerStore(0, profile)).toBe(0);
    expect(kitDailyDemand(4, profile)).toBeCloseTo(totalKitDaily(profile) / 4);
  });
});
