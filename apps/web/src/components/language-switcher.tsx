import { useLocale, useTranslations } from 'use-intl';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { localeRoute } from '#/catalog/locale-data';
import { setLocale } from '#/i18n/i18n.functions';

/** A language's own name, e.g. "English", "Українська". */
export function nativeName(tag: string): string {
  const name =
    new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}

/**
 * Opens the same page in another language: the first path segment changes,
 * search params stay. The choice is also remembered in the `locale` cookie
 * for the next visit of `/`.
 */
export function LanguageSwitcher() {
  const t = useTranslations('common');
  const locale = useLocale();
  const { locales } = localeRoute.useLoaderData();
  const location = useLocation();
  const navigate = useNavigate();
  const save = useServerFn(setLocale);

  return (
    <label className="flex items-center gap-2">
      {t('language')}
      <select
        className="h-11 rounded-control border border-stone bg-ink px-3 text-white"
        value={locale}
        onChange={async (event) => {
          const tag = event.target.value;
          await save({ data: { locale: tag } });
          const rest = location.pathname.split('/').slice(2).join('/');
          await navigate({
            href: `/${tag}${rest ? `/${rest}` : ''}${location.searchStr}`,
          });
        }}
      >
        {locales.map((tag) => (
          <option key={tag} value={tag} lang={tag}>
            {nativeName(tag)}
          </option>
        ))}
      </select>
    </label>
  );
}
