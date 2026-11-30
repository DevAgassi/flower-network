/**
 * Delivery options of a store for an address (FUL-02, ADR-8): pure rules,
 * no I/O. A zone is a radius band around the store; the address belongs to
 * the smallest zone whose radius covers it.
 */

/** Most zones one store may have. */
export const MAX_DELIVERY_ZONES = 20;

/** Largest zone radius, meters (the `delivery_zones_radius` CHECK). */
export const MAX_ZONE_RADIUS_M = 100_000;

/** A WGS 84 point in degrees. */
export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** A zone as the rules need it; money in minor units of the network currency. */
export interface ZoneRule {
  radiusM: number;
  cost: bigint;
  minOrderTotal: bigint;
}

/** Why courier delivery is not offered. */
export type CourierUnavailableReason =
  /** The store has no zones (or no coordinates). */
  | 'no_delivery'
  /** No delivery point was given. */
  | 'address_required'
  /** The point is farther than the store's largest zone. */
  | 'out_of_zone'
  /** The goods total is below the matched zone's minimum. */
  | 'below_minimum';

export type ShippingOption =
  | { method: 'pickup'; available: true; cost: bigint }
  | {
      method: 'courier';
      available: true;
      cost: bigint;
      zoneRadiusM: number;
      distanceM: number;
      minOrderTotal: bigint;
    }
  | {
      method: 'courier';
      available: false;
      reason: CourierUnavailableReason;
      /** Known once a point and the store's coordinates are. */
      distanceM: number | null;
      /** The matched zone's minimum, for `below_minimum`. */
      minOrderTotal: bigint | null;
    };

export type AvailableShippingOption = Extract<
  ShippingOption,
  { available: true }
>;

/** Mean Earth radius (IUGG), meters. */
const EARTH_RADIUS_M = 6_371_008.8;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Straight-line (great-circle, haversine) distance in whole meters. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.latitude)) *
      Math.cos(toRadians(b.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** The smallest zone covering `distanceM`, or `undefined`. */
export function matchZone<T extends ZoneRule>(
  zones: readonly T[],
  distanceM: number,
): T | undefined {
  let best: T | undefined;
  for (const zone of zones) {
    if (zone.radiusM < distanceM) continue;
    if (!best || zone.radiusM < best.radiusM) best = zone;
  }
  return best;
}

/**
 * Courier option for a delivery point. `goodsTotal` is the lines after their
 * discounts, without delivery; it is compared with the zone's minimum.
 */
export function courierOption(input: {
  zones: readonly ZoneRule[];
  store: GeoPoint | null;
  point: GeoPoint | undefined;
  goodsTotal: bigint;
}): ShippingOption {
  const { zones, store, point, goodsTotal } = input;
  const unavailable = (
    reason: CourierUnavailableReason,
    distanceM: number | null = null,
    minOrderTotal: bigint | null = null,
  ): ShippingOption => ({
    method: 'courier',
    available: false,
    reason,
    distanceM,
    minOrderTotal,
  });

  if (!zones.length || !store) return unavailable('no_delivery');
  if (!point) return unavailable('address_required');
  const distanceM = distanceMeters(store, point);
  const zone = matchZone(zones, distanceM);
  if (!zone) return unavailable('out_of_zone', distanceM);
  if (goodsTotal < zone.minOrderTotal) {
    return unavailable('below_minimum', distanceM, zone.minOrderTotal);
  }
  return {
    method: 'courier',
    available: true,
    cost: zone.cost,
    zoneRadiusM: zone.radiusM,
    distanceM,
    minOrderTotal: zone.minOrderTotal,
  };
}

/** Every method's option: pickup is always free and available. */
export function shippingOptions(input: {
  zones: readonly ZoneRule[];
  store: GeoPoint | null;
  point: GeoPoint | undefined;
  goodsTotal: bigint;
}): ShippingOption[] {
  return [
    { method: 'pickup', available: true, cost: 0n },
    courierOption(input),
  ];
}

/** Why courier delivery was refused, in words for a `409`. */
export function courierRefusalMessage(
  option: Extract<ShippingOption, { available: false }>,
): string {
  switch (option.reason) {
    case 'no_delivery':
      return 'This store does not deliver';
    case 'address_required':
      return 'Courier delivery needs the delivery point';
    case 'out_of_zone':
      return `The address is outside the store's delivery zones (${option.distanceM} m away)`;
    case 'below_minimum':
      return `Delivery to this address needs a goods total of at least ${option.minOrderTotal} (minor units)`;
  }
}
