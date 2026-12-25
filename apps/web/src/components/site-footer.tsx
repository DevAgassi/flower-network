import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import { LanguageSwitcher } from './language-switcher';

/** Footer of every page: links to the pages that exist, and the language. */
export function SiteFooter() {
  const t = useTranslations('nav');
  const { locale, defaultLocale, footer } = localeRoute.useLoaderData();
  return (
    <footer className="mt-7 grow bg-ink text-[15px] text-ink-soft md:mt-12">
      <div className="page-column flex flex-wrap items-center gap-x-8 gap-y-3 py-7 md:py-10">
        <span className="basis-full font-serif font-medium tracking-[-0.015em] text-white md:grow md:basis-auto">
          {t('brand')}
        </span>
        <Link
          to="/$locale/products"
          params={{ locale }}
          className="hover:text-white"
        >
          {t('allProducts')}
        </Link>
        <Link
          to="/$locale/stores"
          params={{ locale }}
          className="hover:text-white"
        >
          {t('stores')}
        </Link>
        {footer.sections.includes('blog') && (
          <Link
            to="/$locale/blog"
            params={{ locale }}
            className="hover:text-white"
          >
            {t('blog')}
          </Link>
        )}
        {footer.sections.includes('news') && (
          <Link
            to="/$locale/news"
            params={{ locale }}
            className="hover:text-white"
          >
            {t('news')}
          </Link>
        )}
        {footer.sections.includes('holidays') && (
          <Link
            to="/$locale/holidays"
            params={{ locale }}
            className="hover:text-white"
          >
            {t('holidays')}
          </Link>
        )}
        {footer.items.map(({ slug, title, locale: language }) => (
          <Link
            key={slug}
            to="/$locale/$page"
            params={{ locale, page: slug }}
            lang={
              (language ?? defaultLocale) === locale ? undefined : defaultLocale
            }
            className="hover:text-white"
          >
            {title}
          </Link>
        ))}
        <LanguageSwitcher />
      </div>
    </footer>
  );
}
