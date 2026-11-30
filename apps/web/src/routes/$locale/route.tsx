import {
  Outlet,
  createFileRoute,
  notFound,
  rootRouteId,
} from '@tanstack/react-router';
import { getTaxonomies } from '#/catalog/catalog.functions';
import type { LocaleData } from '#/catalog/locale-data';
import { translatorOf } from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { SiteHeader } from '#/components/site-header';
import { getI18n } from '#/i18n/i18n.functions';

/**
 * Every storefront page lives under its locale (`/uk/…`, STF-01). The layout
 * loads the messages, network settings and category trees of the locale
 * once; a segment that is not one of LOCALES is 404.
 */
export const Route = createFileRoute('/$locale')({
  loader: async ({ params }): Promise<LocaleData> => {
    const i18n = await getI18n({ data: { locale: params.locale } });
    // No catalog is loaded for an unknown locale: the root's untranslated
    // page renders it, not this route's.
    if (!i18n) throw notFound({ routeId: rootRouteId });
    const taxonomies = await getTaxonomies({ data: { locale: i18n.locale } });
    return { ...i18n, taxonomies };
  },
  // Category trees change rarely; after 5 minutes a navigation reloads them
  // so a renamed or new category reaches an open tab.
  staleTime: 5 * 60_000,
  head: ({ loaderData }) =>
    loaderData
      ? { meta: [{ title: translatorOf(loaderData)('meta.title') }] }
      : {},
  component: LocaleLayout,
  notFoundComponent: NotFoundPage,
});

function LocaleLayout() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </>
  );
}
