import { describe, expect, it } from 'vitest';
import {
  courierOption,
  distanceMeters,
  matchZone,
  shippingOptions,
  type ZoneRule,
} from './shipping-options.js';

const store = { latitude: 50.4501, longitude: 30.5234 };
/** A point `km` kilometers due north of the store (1° latitude ≈ 111.195 km). */
const north = (km: number) => ({
  latitude: store.latitude + km / 111.19508,
  longitude: store.longitude,
});

const zones: ZoneRule[] = [
  { radiusM: 7000, cost: 20000n, minOrderTotal: 50000n },
  { radiusM: 3000, cost: 10000n, minOrderTotal: 0n },
];

describe('distanceMeters', () => {
  it('is zero for the same point', () => {
    expect(distanceMeters(store, store)).toBe(0);
  });

  it('measures a meridian arc', () => {
    expect(distanceMeters(store, north(2))).toBeCloseTo(2000, -1);
  });

  it('matches a known city distance (Kyiv – Lviv ≈ 468 km)', () => {
    const lviv = { latitude: 49.8397, longitude: 24.0297 };
    expect(distanceMeters(store, lviv) / 1000).toBeCloseTo(468, -1);
  });

  it('is symmetric', () => {
    const p = { latitude: 50.4, longitude: 30.6 };
    expect(distanceMeters(store, p)).toBe(distanceMeters(p, store));
  });
});

describe('matchZone', () => {
  it('picks the smallest zone covering the distance', () => {
    expect(matchZone(zones, 1000)?.radiusM).toBe(3000);
    expect(matchZone(zones, 3000)?.radiusM).toBe(3000);
    expect(matchZone(zones, 3001)?.radiusM).toBe(7000);
  });

  it('finds nothing beyond the largest radius', () => {
    expect(matchZone(zones, 7001)).toBeUndefined();
  });
});

describe('courierOption', () => {
  const base = { zones, store, goodsTotal: 100000n };

  it('prices an address in the inner zone', () => {
    const option = courierOption({ ...base, point: north(2) });
    expect(option).toMatchObject({
      method: 'courier',
      available: true,
      cost: 10000n,
      zoneRadiusM: 3000,
    });
  });

  it('prices an address in the outer zone', () => {
    expect(courierOption({ ...base, point: north(5) })).toMatchObject({
      available: true,
      cost: 20000n,
      zoneRadiusM: 7000,
    });
  });

  it('refuses below the zone minimum and says the minimum', () => {
    expect(
      courierOption({ ...base, point: north(5), goodsTotal: 49999n }),
    ).toMatchObject({
      available: false,
      reason: 'below_minimum',
      minOrderTotal: 50000n,
    });
  });

  it('accepts exactly the minimum', () => {
    expect(
      courierOption({ ...base, point: north(5), goodsTotal: 50000n }).available,
    ).toBe(true);
  });

  it('refuses outside every zone with the distance', () => {
    const option = courierOption({ ...base, point: north(10) });
    expect(option).toMatchObject({ available: false, reason: 'out_of_zone' });
    expect(option.available === false && option.distanceM).toBeGreaterThan(
      9900,
    );
  });

  it('refuses a store without zones or coordinates', () => {
    expect(
      courierOption({ ...base, zones: [], point: north(1) }),
    ).toMatchObject({ available: false, reason: 'no_delivery' });
    expect(
      courierOption({ ...base, store: null, point: north(1) }),
    ).toMatchObject({ available: false, reason: 'no_delivery' });
  });

  it('asks for a point when none is given', () => {
    expect(courierOption({ ...base, point: undefined })).toMatchObject({
      available: false,
      reason: 'address_required',
    });
  });
});

describe('shippingOptions', () => {
  it('always offers a free pickup first', () => {
    const options = shippingOptions({
      zones: [],
      store,
      point: undefined,
      goodsTotal: 0n,
    });
    expect(options[0]).toEqual({ method: 'pickup', available: true, cost: 0n });
    expect(options[1]).toMatchObject({ method: 'courier', available: false });
  });
});
