export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** `house` is the building itself, `street` only some point of the street. */
export type AddressPrecision = 'house' | 'street';

export interface FoundAddress extends GeoPoint {
  /** One line from the city to the house: `Київ, вулиця Хрещатик, 22`. */
  address: string;
  precision: AddressPrecision;
}

/**
 * A service that turns addresses into points and back. Both methods throw
 * when it gives no answer; the message must hold neither the address nor the
 * point, because it is logged.
 */
export interface Geocoder {
  /** Best match first. `near` puts closer addresses higher. */
  search(
    text: string,
    options: { country: string; near?: GeoPoint },
  ): Promise<FoundAddress[]>;
  /** The address next to a point; null when there is none close enough. */
  reverse(point: GeoPoint): Promise<FoundAddress | null>;
}

/** Injection token: a `Geocoder`, or null when the search is off. */
export const GEOCODER = Symbol('GEOCODER');
