import { useLocale, useTranslations } from 'use-intl';
import { getRouteApi, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { setLocale } from '#/i18n/i18n.functions';

const rootRoute = getRouteApi('__root__');

/** A language's own name, e.g. "English", "Українська". */
function nativeName(tag: string): string {
  const name =
    new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}

export function LanguageSwitcher() {
  const t = useTranslations('common');
  const locale = useLocale();
  const { locales } = rootRoute.useLoaderData();
  const router = useRouter();
  const save = useServerFn(setLocale);

  return (
    <label className="text-sm">
      {t('language')}{' '}
      <select
        className="rounded border px-2 py-1"
        value={locale}
        onChange={async (event) => {
          await save({ data: { locale: event.target.value } });
          await router.invalidate();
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
