import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { cartCount } from '#/cart/cart-logic';
import { useCartQuery } from '#/cart/use-cart';
import { localeRoute } from '#/catalog/locale-data';
import { type SiteTab, tabOf } from '#/catalog/navigation';
import { BagIcon, FlowerIcon, HomeIcon, PinIcon, SearchIcon } from './icons';

const ITEM =
  'flex h-16 min-w-0 flex-col items-center justify-center gap-0.5 text-xs leading-[1.3]';
const look = (on: boolean) =>
  on ? `${ITEM} font-semibold text-rose` : `${ITEM} text-stone`;

function TabIcon({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={`relative flex h-[30px] w-12 items-center justify-center rounded-full ${on ? 'bg-rose-tint' : ''}`}
    >
      {children}
    </span>
  );
}

/** Bottom navigation of a phone. Search opens a field under the header. */
export function SiteTabBar({
  pathname,
  searchOpen,
  onSearch,
}: {
  pathname: string;
  searchOpen: boolean;
  onSearch: () => void;
}) {
  const t = useTranslations('nav');
  const { locale } = localeRoute.useLoaderData();
  const { data: cart } = useCartQuery(locale);
  const lines = cart?.items.length ?? 0;
  // With the search field open its tab is the active one.
  const active = searchOpen ? undefined : tabOf(pathname);
  const current = (tab: SiteTab) => (active === tab ? 'page' : undefined);

  return (
    <nav
      aria-label={t('quickNav')}
      className="sticky bottom-0 z-10 grid grid-cols-5 bg-white px-1.5 pb-[env(safe-area-inset-bottom)] shadow-bar md:hidden"
    >
      <Link
        to="/$locale"
        params={{ locale }}
        aria-current={current('home')}
        className={look(active === 'home')}
      >
        <TabIcon on={active === 'home'}>
          <HomeIcon />
        </TabIcon>
        {t('home')}
      </Link>
      <Link
        to="/$locale/products"
        params={{ locale }}
        aria-current={current('catalog')}
        className={look(active === 'catalog')}
      >
        <TabIcon on={active === 'catalog'}>
          <FlowerIcon />
        </TabIcon>
        {t('catalog')}
      </Link>
      <button
        type="button"
        aria-expanded={searchOpen}
        onClick={onSearch}
        className={look(searchOpen)}
      >
        <TabIcon on={searchOpen}>
          <SearchIcon />
        </TabIcon>
        {t('search')}
      </button>
      <Link
        to="/$locale/stores"
        params={{ locale }}
        aria-current={current('stores')}
        className={look(active === 'stores')}
      >
        <TabIcon on={active === 'stores'}>
          <PinIcon />
        </TabIcon>
        {t('stores')}
      </Link>
      <Link
        to="/$locale/cart"
        params={{ locale }}
        aria-current={current('cart')}
        aria-label={t('cartLabel', { count: lines })}
        className={look(active === 'cart')}
      >
        <TabIcon on={active === 'cart'}>
          <BagIcon />
          {lines > 0 && (
            <span className="absolute -top-[3px] left-[27px] h-[18px] min-w-[18px] rounded-full bg-rose px-[5px] text-center text-xs leading-[18px] font-semibold text-white">
              {cartCount(lines)}
            </span>
          )}
        </TabIcon>
        {t('cart')}
      </Link>
    </nav>
  );
}
