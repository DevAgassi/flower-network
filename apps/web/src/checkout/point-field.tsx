import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { FieldError } from '#/components/form-field';
import { DeliveryMap } from './delivery-map';
import type { MapPoint } from './map-area';

/** The delivery point on the map, with the hint how to set it. */
export function PointField({
  stores,
  storeName,
  point,
  onChange,
  map,
  missing,
  children,
}: {
  stores: readonly MapPoint[];
  storeName?: string;
  point: MapPoint | null;
  onChange: (point: MapPoint) => void;
  map: { tileUrl: string; attribution: string };
  /** The form was sent without a point. */
  missing: boolean;
  /** What is known about the point: the cost of the delivery. */
  children?: ReactNode;
}) {
  const t = useTranslations('checkout');
  return (
    <div
      tabIndex={-1}
      data-invalid={missing || undefined}
      className="scroll-my-24 outline-none"
    >
      <DeliveryMap
        stores={stores}
        storeName={storeName}
        point={point}
        onPointChange={onChange}
        tileUrl={map.tileUrl}
        attribution={map.attribution}
        label={t('mapLabel')}
      />
      {missing && <FieldError>{t('pointRequired')}</FieldError>}
      {children}
      <p className="mt-1.5 text-sm text-stone">{t('mapHint')}</p>
    </div>
  );
}
