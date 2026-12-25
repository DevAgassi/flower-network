import { useTranslations } from 'use-intl';
import { FactsRows } from './facts';

/** What a store takes for delivery, ready to show. */
export interface StoreDelivery {
  id: string;
  name: string;
  zones: {
    /** The farthest address of the zone: `3 km`. */
    distance: string;
    /** Null when the delivery is free. */
    cost: string | null;
    /** The smallest order that is delivered there; null for any. */
    minOrder: string | null;
  }[];
}

/** Delivery prices by distance, a table for every store. */
export function DeliveryPrices({
  title,
  stores,
}: {
  title: string;
  stores: StoreDelivery[];
}) {
  const t = useTranslations('contentPage.delivery');
  if (!stores.length) return null;
  return (
    <section>
      <h2 className="section-title">{title}</h2>
      <div className="mt-6 grid gap-10 lg:grid-cols-2 lg:gap-12">
        {stores.map((store) => (
          <div key={store.id} className="min-w-0">
            <h3 className="mb-3.5 font-serif text-[22px] leading-[1.25] tracking-[-0.015em] break-words">
              {store.name}
            </h3>
            <FactsRows
              rows={store.zones.map(({ distance, cost, minOrder }) => ({
                id: distance,
                name: t('upTo', { distance }),
                note: minOrder
                  ? t('minOrder', { amount: minOrder })
                  : undefined,
                value: cost ?? t('free'),
              }))}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
