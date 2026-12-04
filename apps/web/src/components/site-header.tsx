import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { categorySplat, childTaxons } from '#/catalog/catalog-paths';
import { localeRoute } from '#/catalog/locale-data';
import { useCustomerQuery } from '#/account/use-customer';
import { useCartQuery } from '#/cart/use-cart';
import { LanguageSwitcher } from './language-switcher';

/** Logo, top-level categories of every taxonomy, search and language. */
export function SiteHeader() {
  const t = useTranslations('nav');
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const navigate = useNavigate();
  const { data: cart } = useCartQuery(locale);
  const { data: customer } = useCustomerQuery();
  const lines = cart?.items.length ?? 0;

  return (
    <header className="border-b">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
        <Link to="/$locale" params={{ locale }} className="text-xl font-bold">
          {t('brand')}
        </Link>
        <form
          role="search"
          className="flex flex-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const q = String(
              new FormData(event.currentTarget).get('q') ?? '',
            ).trim();
            void navigate({
              to: '/$locale/products',
              params: { locale },
              search: q.length >= 2 ? { q } : {},
            });
          }}
        >
          <input
            name="q"
            type="search"
            minLength={2}
            maxLength={100}
            placeholder={t('searchPlaceholder')}
            aria-label={t('search')}
            className="min-w-0 flex-1 rounded border px-3 py-1"
          />
          <button type="submit" className="rounded border px-3 py-1">
            {t('search')}
          </button>
        </form>
        <Link
          to="/$locale/cart"
          params={{ locale }}
          className="rounded border px-3 py-1"
          aria-label={t('cartLabel', { count: lines })}
        >
          {t('cart')}
          {lines > 0 && (
            <span className="ml-1 rounded-full bg-neutral-900 px-2 text-xs text-white">
              {lines}
            </span>
          )}
        </Link>
        {customer ? (
          <Link
            to="/$locale/account"
            params={{ locale }}
            className="rounded border px-3 py-1"
          >
            {t('account')}
          </Link>
        ) : (
          <Link
            to="/$locale/account/sign-in"
            params={{ locale }}
            className="rounded border px-3 py-1"
          >
            {t('signIn')}
          </Link>
        )}
        <LanguageSwitcher />
      </div>
      <nav
        aria-label={t('categories')}
        className="mx-auto flex max-w-6xl flex-wrap gap-x-4 gap-y-1 px-4 pb-3 text-sm"
      >
        <Link
          to="/$locale/products"
          params={{ locale }}
          className="font-semibold hover:underline"
        >
          {t('allProducts')}
        </Link>
        {taxonomies.flatMap((taxonomy) =>
          childTaxons(taxonomy, null).map((taxon) => (
            <Link
              key={taxon.id}
              to="/$locale/c/$"
              params={{
                locale,
                _splat: categorySplat(taxonomy.slug, taxon.path),
              }}
              className="hover:underline"
            >
              {taxon.name}
            </Link>
          )),
        )}
      </nav>
    </header>
  );
}
