export type LocationKind = 'store' | 'warehouse';

export type CoordinateProblem =
  | 'storeNeedsCoordinates'
  | 'bothOrNeither'
  | 'notANumber'
  | 'latitudeRange'
  | 'longitudeRange';

export type Coordinates =
  | { ok: true; latitude: number | null; longitude: number | null }
  | { ok: false; problem: CoordinateProblem };

function parse(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (normalized === '') return null;
  return /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : Number.NaN;
}

/**
 * Latitude and longitude as typed in the form. Mirrors the API rules: a store
 * needs both, a warehouse may have both or neither, latitude -90..90, longitude
 * -180..180. A comma is accepted as the decimal separator.
 */
export function parseCoordinates(
  kind: LocationKind,
  latitudeText: string,
  longitudeText: string,
): Coordinates {
  const latitude = parse(latitudeText);
  const longitude = parse(longitudeText);
  if (latitude === null && longitude === null) {
    return kind === 'store'
      ? { ok: false, problem: 'storeNeedsCoordinates' }
      : { ok: true, latitude: null, longitude: null };
  }
  if (latitude === null || longitude === null) {
    return { ok: false, problem: 'bothOrNeither' };
  }
  if (Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return { ok: false, problem: 'notANumber' };
  }
  if (latitude < -90 || latitude > 90) {
    return { ok: false, problem: 'latitudeRange' };
  }
  if (longitude < -180 || longitude > 180) {
    return { ok: false, problem: 'longitudeRange' };
  }
  return { ok: true, latitude, longitude };
}
