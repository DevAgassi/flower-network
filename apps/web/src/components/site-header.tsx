import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { useCustomerQuery } from '#/account/use-customer';
import { cartCount } from '#/cart/cart-logic';
import { useCartQuery } from '#/cart/use-cart';
import { rememberStore } from '#/catalog/chosen-store';
import { localeRoute } from '#/catalog/locale-data';
import { topLinks } from '#/catalog/navigation';
import { useStoreChoice } from '#/catalog/use-chosen-store';
import { buttonClass } from './button-class';
import { CatalogIcon, CloseIcon, PersonIcon } from './icons';
import { SiteMenu, SiteMenuPhone } from './site-menu';

/** What is open under the header; the search panel exists on a phone only. */
export type HeaderPanel = 'menu' | 'search' | null;

const PANEL_ID = 'site-panel';

interface SiteHeaderProps {
  panel: HeaderPanel;
  setPanel: (panel: HeaderPanel) => void;
}

/**
 * Header of every page. A computer gets two rows (logo, catalog, search,
 * store, cart, account; then the categories), a phone gets the catalog
 * button, the logo and the account: the rest is in the tab bar.
 */
export function SiteHeader({ panel, setPanel }: SiteHeaderProps) {
  const t = useTranslations('nav');
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const menuOpen = panel === 'menu';
  const toggleMenu = () => setPanel(menuOpen ? null : 'menu');

  return (
    <header
      className="sticky top-0 z-20 bg-white shadow-sm md:relative md:border-b md:border-line"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && panel) setPanel(null);
      }}
    >
      <div className="hidden md:block">
        <div className="page-column flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5">
          <Logo className="text-[21px]" />
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls={PANEL_ID}
            onClick={toggleMenu}
            className={`${buttonClass.soft} h-11 text-base`}
          >
            {menuOpen ? t('closeCatalog') : t('catalog')}
          </button>
          <SearchForm
            onDone={() => setPanel(null)}
            className="min-w-0 flex-[1_1_240px]"
          />
          <StorePicker />
          <CartLink />
          <AccountLink />
        </div>
        <nav
          aria-label={t('categories')}
          className="page-column swipe-row gap-[26px] pb-3.5 text-[15px] whitespace-nowrap"
        >
          <Link to="/$locale/products" params={{ locale }}>
            {t('allProducts')}
          </Link>
          {taxonomies.flatMap((taxonomy) =>
            topLinks(taxonomy).map((link) => (
              <Link
                key={link.id}
                to="/$locale/$"
                params={{ locale, _splat: link.splat }}
              >
                {link.name}
              </Link>
            )),
          )}
        </nav>
      </div>

      <div className="grid h-15 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-3 px-4 md:hidden">
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls={PANEL_ID}
          aria-label={menuOpen ? t('closeCatalog') : t('openCatalog')}
          onClick={toggleMenu}
          className="flex size-11 items-center justify-center rounded-xl bg-sky-deep shadow-sm"
        >
          {menuOpen ? <CloseIcon /> : <CatalogIcon />}
        </button>
        <Logo className="justify-self-center text-[22px]" />
        <AccountLink icon />
      </div>

      <div
        id={PANEL_ID}
        hidden={!panel}
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-124px)] overflow-y-auto shadow-xl md:max-h-none md:overflow-visible md:shadow-none"
      >
        {panel === 'menu' && (
          // A click on a link of the page that is already open changes no
          // address, so the menu closes here too.
          <div onClick={() => setPanel(null)}>
            <div className="hidden md:block">
              <SiteMenu />
            </div>
            <div className="md:hidden">
              <SiteMenuPhone />
            </div>
          </div>
        )}
        {panel === 'search' && (
          <div className="bg-milk p-4 md:hidden">
            <SearchForm autoFocus onDone={() => setPanel(null)} />
          </div>
        )}
      </div>
    </header>
  );
}

function Logo({ className }: { className: string }) {
  const t = useTranslations('nav');
  const { locale } = localeRoute.useLoaderData();
  return (
    <Link
      to="/$locale"
      params={{ locale }}
      className={`font-serif leading-none font-medium tracking-[-0.02em] whitespace-nowrap ${className}`}
    >
      {t('brand')}
    </Link>
  );
}

/** Search by name; the result is the product list with `?q=`. */
function SearchForm({
  autoFocus = false,
  className = '',
  onDone,
}: {
  autoFocus?: boolean;
  className?: string;
  onDone: () => void;
}) {
  const t = useTranslations('nav');
  const { locale } = localeRoute.useLoaderData();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  return (
    <form
      role="search"
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        const q = String(
          new FormData(event.currentTarget).get('q') ?? '',
        ).trim();
        onDone();
        void navigate({
          to: '/$locale/products',
          params: { locale },
          search: q.length >= 2 ? { q } : {},
        });
      }}
    >
      <input
        ref={input}
        name="q"
        type="search"
        enterKeyHint="search"
        minLength={2}
        maxLength={100}
        placeholder={t('searchPlaceholder')}
        aria-label={t('search')}
        className="h-11 w-full min-w-0 rounded-control border border-line bg-milk px-4 text-base"
      />
    </form>
  );
}

/**
 * The store the visitor shops in: on a listing the one of the URL, elsewhere
 * the remembered one. A choice keeps the other filters of a listing; on any
 * other page it opens the products of that store. A store without products
 * is off, as in the filter panel.
 */
function StorePicker() {
  const t = useTranslations('nav');
  const { locale, stores } = localeRoute.useLoaderData();
  const navigate = useNavigate();
  const { listing, search, chosen, usable } = useStoreChoice(locale, stores);
  if (!stores.length) return null;

  return (
    <label className="flex h-11 items-center gap-1 text-[15px]">
      {t('store')}
      <select
        value={chosen ?? ''}
        onChange={(event) => {
          const store = event.target.value || undefined;
          // First: "all stores" must not get the former store back.
          rememberStore(store);
          if (listing) {
            // The cursor belongs to the list of the previous store.
            void navigate({
              to: '.',
              search: { ...search, cursor: undefined, store },
            });
          } else {
            void navigate({
              to: '/$locale/products',
              params: { locale },
              search: { store },
            });
          }
        }}
        className="h-11 max-w-[180px] truncate bg-transparent"
      >
        <option value="">{t('allStores')}</option>
        {stores.map((store) => (
          <option
            key={store.id}
            value={store.id}
            disabled={
              store.id !== chosen && usable?.includes(store.id) === false
            }
          >
            {store.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function CartLink() {
  const t = useTranslations('nav');
  const { locale } = localeRoute.useLoaderData();
  const { data: cart } = useCartQuery(locale);
  const lines = cart?.items.length ?? 0;
  return (
    <Link
      to="/$locale/cart"
      params={{ locale }}
      aria-label={t('cartLabel', { count: lines })}
      className="flex h-11 items-center gap-1.5 px-1 text-[15px] whitespace-nowrap"
    >
      {t('cart')}
      <span className="h-[22px] min-w-[22px] rounded-full bg-rose px-1.5 text-center text-[13px] leading-[22px] text-white">
        {cartCount(lines)}
      </span>
    </Link>
  );
}

function AccountLink({ icon = false }: { icon?: boolean }) {
  const t = useTranslations('nav');
  const { locale } = localeRoute.useLoaderData();
  const { data: customer } = useCustomerQuery();
  const label = customer ? t('account') : t('signIn');
  const className = icon
    ? 'flex size-11 items-center justify-center'
    : 'flex h-11 items-center px-1 text-[15px] whitespace-nowrap';
  return (
    <Link
      to={customer ? '/$locale/account' : '/$locale/account/sign-in'}
      params={{ locale }}
      aria-label={icon ? label : undefined}
      className={className}
    >
      {icon ? <PersonIcon /> : label}
    </Link>
  );
}
