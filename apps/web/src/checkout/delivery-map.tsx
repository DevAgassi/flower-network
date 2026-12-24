import type { Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useRef } from 'react';

export interface MapPoint {
  latitude: number;
  longitude: number;
}

interface Props {
  /** Where the map starts when there is no point yet. */
  center: MapPoint;
  /** Set when `center` is the store of the order: it gets a marker with this name. */
  storeName?: string;
  point: MapPoint | null;
  onPointChange: (point: MapPoint) => void;
  tileUrl: string;
  attribution: string;
  /** Accessible name of the map region. */
  label: string;
}

const START_ZOOM = 12;

/**
 * Map where the customer places the delivery pin: a click sets it, a drag
 * moves it, and a point set from outside (a saved address) moves it too.
 * Leaflet touches `window`, so it is loaded in an effect, never during server
 * rendering.
 */
export function DeliveryMap({
  center,
  storeName,
  point,
  onPointChange,
  tileUrl,
  attribution,
  label,
}: Props) {
  const { latitude: centerLatitude, longitude: centerLongitude } = center;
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
      const store: [number, number] = [centerLatitude, centerLongitude];
      const at = current.current;
      const map = L.map(container.current).setView(
        at ? [at.latitude, at.longitude] : store,
        START_ZOOM,
      );
      instance = map;
      L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map);
      if (storeName) {
        L.circleMarker(store, {
          radius: 9,
          color: '#166534',
          fillColor: '#22c55e',
          fillOpacity: 0.9,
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
            html: '<div style="width:22px;height:22px;border-radius:50%;background:#dc2626;border:3px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.6)"></div>',
            iconSize: [22, 22],
            iconAnchor: [11, 11],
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
        map.panTo([at.latitude, at.longitude]);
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
    // The map is created once per center and tile source.
  }, [centerLatitude, centerLongitude, storeName, tileUrl, attribution]);

  useEffect(() => {
    showPin.current?.(point);
  }, [point]);

  return (
    <div
      ref={container}
      role="application"
      aria-label={label}
      // `isolate`: Leaflet gives its controls a z-index above the site header.
      className="isolate h-80 w-full rounded-card border"
    />
  );
}
