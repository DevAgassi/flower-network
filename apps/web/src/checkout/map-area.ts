export interface MapPoint {
  latitude: number;
  longitude: number;
}

/** South-west and north-east corners, as Leaflet takes them. */
export type MapArea = [[number, number], [number, number]];

/** About 55 km: wider than any delivery zone, and still the same region. */
const MARGIN = 0.5;

/** The smallest area that holds all points; null without any. */
export function areaOf(points: readonly MapPoint[]): MapArea | null {
  if (!points.length) return null;
  const latitudes = points.map(({ latitude }) => latitude);
  const longitudes = points.map(({ longitude }) => longitude);
  return [
    [Math.min(...latitudes), Math.min(...longitudes)],
    [Math.max(...latitudes), Math.max(...longitudes)],
  ];
}

/**
 * Where the map lets the customer go: around the stores and the point, so a
 * careless zoom does not end up in another country.
 */
export function reachOf(
  stores: readonly MapPoint[],
  point: MapPoint | null,
): MapArea | null {
  const area = areaOf(point ? [...stores, point] : stores);
  if (!area) return null;
  const [[south, west], [north, east]] = area;
  return [
    [south - MARGIN, west - MARGIN],
    [north + MARGIN, east + MARGIN],
  ];
}
