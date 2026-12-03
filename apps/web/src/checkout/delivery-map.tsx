import type { Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useRef } from 'react';

export interface MapPoint {
  latitude: number;
  longitude: number;
}

interface Props {
  /** The store: the map starts here and shows a marker. */
  store: MapPoint;
  storeName: string;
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
 * moves it. Leaflet touches `window`, so it is loaded in an effect, never
 * during server rendering.
 */
export function DeliveryMap({
  store,
  storeName,
  point,
  onPointChange,
  tileUrl,
  attribution,
  label,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const leaflet = useRef<typeof import('leaflet') | null>(null);
  // Always the latest callback and point, without re-creating the map.
  const onChange = useRef(onPointChange);
  const current = useRef(point);
  useEffect(() => {
    onChange.current = onPointChange;
    current.current = point;
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [L] = await Promise.all([
        import('leaflet'),
        import('leaflet/dist/leaflet.css'),
      ]);
      if (cancelled || !container.current) return;
      leaflet.current = L;
      const instance = L.map(container.current).setView(
        [store.latitude, store.longitude],
        START_ZOOM,
      );
      map.current = instance;
      L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(instance);
      L.circleMarker([store.latitude, store.longitude], {
        radius: 9,
        color: '#166534',
        fillColor: '#22c55e',
        fillOpacity: 0.9,
      })
        .bindTooltip(storeName)
        .addTo(instance);

      const place = (lat: number, lng: number) => {
        if (pin.current) {
          pin.current.setLatLng([lat, lng]);
          return;
        }
        // A divIcon: the default image icons break under bundlers.
        const marker = L.marker([lat, lng], {
          draggable: true,
          icon: L.divIcon({
            className: '',
            html: '<div style="width:22px;height:22px;border-radius:50%;background:#dc2626;border:3px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.6)"></div>',
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          }),
        }).addTo(instance);
        marker.on('dragend', () => {
          const { lat: la, lng: ln } = marker.getLatLng();
          onChange.current({ latitude: la, longitude: ln });
        });
        pin.current = marker;
      };
      if (current.current) {
        place(current.current.latitude, current.current.longitude);
      }
      instance.on('click', (event) => {
        place(event.latlng.lat, event.latlng.lng);
        onChange.current({
          latitude: event.latlng.lat,
          longitude: event.latlng.lng,
        });
      });
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      pin.current = null;
    };
    // The map is created once per store and tile source.
  }, [store.latitude, store.longitude, storeName, tileUrl, attribution]);

  return (
    <div
      ref={container}
      role="application"
      aria-label={label}
      className="h-80 w-full rounded border"
    />
  );
}
