import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import type { StoreOption } from '#/catalog/catalog.functions';
import { buttonClass } from './button-class';
import { PinIcon } from './icons';
import { StoreHours } from './store-hours';

/** Stores with their address, phone, hours and the way to their products. */
export function StoreList({
  stores,
  locale,
  heading: Heading,
}: {
  stores: readonly StoreOption[];
  locale: string;
  /** Level of the names: one below the heading over the list. */
  heading: 'h2' | 'h3';
}) {
  const t = useTranslations('stores');
  return (
    <ul className="mt-5 grid gap-2.5 md:gap-3.5 lg:grid-cols-2">
      {stores.map((store) => (
        <li
          key={store.id}
          className="flex min-w-0 items-center gap-3.5 rounded-card bg-white px-4 py-3.5 shadow-md md:px-5 md:py-[18px]"
        >
          <span className="flex size-11 flex-none items-center justify-center rounded-full bg-rose-tint text-rose">
            <PinIcon />
          </span>
          <div className="min-w-0 flex-1 text-[15px] text-stone">
            <Heading className="text-[17px] leading-[1.3] font-semibold text-ink">
              {store.name}
            </Heading>
            <p className="mt-0.5">{store.address}</p>
            {store.phone && (
              <p className="mt-0.5">
                <a href={`tel:${store.phone}`}>{store.phone}</a>
              </p>
            )}
            <StoreHours hours={store.hours} className="mt-0.5 block text-sm" />
          </div>
          <Link
            to="/$locale/products"
            params={{ locale }}
            search={{ store: store.id }}
            aria-label={t('chooseLabel', { name: store.name })}
            className={`${buttonClass.plain} h-11 flex-none`}
          >
            {t('choose')}
          </Link>
        </li>
      ))}
    </ul>
  );
}
