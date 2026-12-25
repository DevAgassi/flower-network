import type { Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useRef } from 'react';
import { areaOf, type MapPoint, reachOf } from './map-area';

interface Props {
  /** The map shows them when there is no point yet, and stays around them. */
  stores: readonly MapPoint[];
  /** Set for the one store of the order: it gets a marker with this name. */
  storeName?: string;
  point: MapPoint | null;
  onPointChange: (point: MapPoint) => void;
  tileUrl: string;
  attribution: string;
  /** Accessible name of the map region. */
  label: string;
}

const START_ZOOM = 12;
const PIN_ZOOM = 16;

/** The pin; its point is at 20, 46. */
const PIN =
  '<svg aria-hidden="true" width="40" height="48" viewBox="0 0 40 48" style="color:var(--color-rose)"><path d="M20 46C20 46 36 30 36 18A16 16 0 0 0 4 18C4 30 20 46 20 46Z" fill="currentColor" stroke="#ffffff" stroke-width="2"/><circle cx="20" cy="18" r="6" fill="#ffffff"/></svg>';

/**
 * Map where the customer places the delivery pin: a click sets it, a drag
 * moves it, and a point set from outside (a saved address) moves it too.
 * Leaflet touches `window`, so it is loaded in an effect, never during server
 * rendering.
 */
export function DeliveryMap({
  stores,
  storeName,
  point,
  onPointChange,
  tileUrl,
  attribution,
  label,
}: Props) {
  // By value: a new array with the same stores must not re-create the map.
  const storesKey = JSON.stringify(stores);
  const container = useRef<HTMLDivElement>(null);
  const pin = useRef<Marker | null>(null);
  /** Shows the pin at a point, or removes it; null until the map is ready. */
  const showPin = useRef<((point: MapPoint | null) => void) | null>(null);
  // Always the latest callback and point, without re-creating the map.
  const onChange = useRef(onPointChange);
  const current = useRef(point);
  useEffect(() => {
    onChange.current = onPointChange;
    current.current = point;
  });

  useEffect(() => {
    let cancelled = false;
    let instance: LeafletMap | null = null;
    void (async () => {
      const [L] = await Promise.all([
        import('leaflet'),
        import('leaflet/dist/leaflet.css'),
      ]);
      if (cancelled || !container.current) return;
      const shops = JSON.parse(storesKey) as MapPoint[];
      const start = current.current;
      const map = L.map(container.current, {
        // The wheel scrolls the page until the customer uses the map.
        scrollWheelZoom: false,
        maxBoundsViscosity: 1,
      });
      instance = map;
      const area = areaOf(shops);
      if (start) map.setView([start.latitude, start.longitude], START_ZOOM);
      else if (area) map.fitBounds(area, { maxZoom: START_ZOOM });
      const limit = (at: MapPoint | null) => {
        const reach = reachOf(shops, at);
        if (!reach) return;
        map.setMinZoom(0);
        map.setMinZoom(Math.min(map.getBoundsZoom(reach), map.getZoom()));
        map.setMaxBounds(reach);
      };
      limit(start);
      map.on('focus', () => map.scrollWheelZoom.enable());
      map.on('blur', () => map.scrollWheelZoom.disable());
      L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map);
      const [store] = shops;
      if (storeName && store) {
        L.circleMarker([store.latitude, store.longitude], {
          radius: 9,
          // `--color-blue`: Leaflet writes an attribute, which takes no variable.
          color: '#ffffff',
          weight: 3,
          fillColor: '#1f5f99',
          fillOpacity: 1,
        })
          .bindTooltip(storeName)
          .addTo(map);
      }

      const place = (at: MapPoint) => {
        if (pin.current) {
          pin.current.setLatLng([at.latitude, at.longitude]);
          return;
        }
        // A divIcon: the default image icons break under bundlers.
        const marker = L.marker([at.latitude, at.longitude], {
          draggable: true,
          icon: L.divIcon({
            className: '',
            html: PIN,
            iconSize: [40, 48],
            iconAnchor: [20, 46],
          }),
        }).addTo(map);
        marker.on('dragend', () => {
          const { lat, lng } = marker.getLatLng();
          onChange.current({ latitude: lat, longitude: lng });
        });
        pin.current = marker;
      };
      showPin.current = (at) => {
        if (!at) {
          pin.current?.remove();
          pin.current = null;
          return;
        }
        const shown = pin.current?.getLatLng();
        // The customer's own click or drag: the pin is already there.
        if (shown?.lat === at.latitude && shown.lng === at.longitude) return;
        place(at);
        limit(at);
        // An address found by its text: close enough to check the house.
        map.setView(
          [at.latitude, at.longitude],
          Math.max(map.getZoom(), PIN_ZOOM),
        );
      };
      if (current.current) place(current.current);
      map.on('click', (event) => {
        const at = {
          latitude: event.latlng.lat,
          longitude: event.latlng.lng,
        };
        place(at);
        onChange.current(at);
      });
    })();
    return () => {
      cancelled = true;
      instance?.remove();
      showPin.current = null;
      pin.current = null;
    };
    // The map is created once per stores and tile source.
  }, [storesKey, storeName, tileUrl, attribution]);

  useEffect(() => {
    showPin.current?.(point);
  }, [point]);

  return (
    <div
      ref={container}
      role="application"
      aria-label={label}
      // `isolate`: Leaflet gives its controls a z-index above the site header.
      className="isolate h-[220px] w-full rounded-control border border-line md:h-[260px]"
    />
  );
}
