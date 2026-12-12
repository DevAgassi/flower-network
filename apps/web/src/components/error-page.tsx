import { useParams, useRouter } from '@tanstack/react-router';
import { createTranslator } from 'use-intl/core';
import type { EnglishMessages } from '../i18n/messages';

type ErrorPageMessages = EnglishMessages['errorPage'];

// Only the `errorPage` namespace of each catalog reaches the client bundle;
// the rest of the catalogs is tree-shaken. Path is relative to this file.
const namespaces = import.meta.glob<Partial<ErrorPageMessages>>(
  '../../messages/*.json',
  { import: 'errorPage', eager: true },
);

const catalogs = new Map<string, Partial<ErrorPageMessages>>();
for (const [path, messages] of Object.entries(namespaces)) {
  const locale = /([^/]+)\.json$/.exec(path)?.[1];
  if (locale) catalogs.set(locale, messages);
}

/** The URL's locale segment when a catalog exists for it, else English. */
export function errorLocale(param: string | undefined): string {
  return param && catalogs.has(param) ? param : 'en';
}

/**
 * Shown for any error a route throws (the API is down, a bug). It must work
 * when the `/$locale` layout failed to load, so it has no `I18nProvider`: the
 * text comes from the bundled `errorPage` namespace and the URL's locale.
 */
export function ErrorPage({ error }: { error: unknown }) {
  const router = useRouter();
  const { locale: param } = useParams({ strict: false });
  const locale = errorLocale(param);
  const t = createTranslator({
    locale,
    // English fills any key a catalog lacks.
    messages: {
      errorPage: { ...catalogs.get('en'), ...catalogs.get(locale) },
    } as EnglishMessages,
    namespace: 'errorPage',
  });
  return (
    <div className="py-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p className="mt-4">{t('body')}</p>
      <p className="mt-4">
        <button
          type="button"
          className="underline"
          // `invalidate` reruns the loaders and resets the boundary once they
          // finish. Calling the boundary's `reset` first rendered the route
          // without loader data and threw.
          onClick={() => void router.invalidate()}
        >
          {t('retry')}
        </button>
      </p>
      {import.meta.env.DEV && (
        <details className="mt-4">
          <summary>{t('details')}</summary>
          <pre className="whitespace-pre-wrap">
            {error instanceof Error ? error.message : String(error)}
          </pre>
        </details>
      )}
    </div>
  );
}
