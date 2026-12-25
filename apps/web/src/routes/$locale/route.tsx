import {
  Outlet,
  createFileRoute,
  notFound,
  rootRouteId,
  useLocation,
} from '@tanstack/react-router';
import { useState } from 'react';
import { getActiveStores, getTaxonomies } from '#/catalog/catalog.functions';
import type { LocaleData } from '#/catalog/locale-data';
import { translatorOf } from '#/catalog/locale-data';
import { useStoreMemory } from '#/catalog/use-chosen-store';
import { NotFoundPage } from '#/components/not-found-page';
import { SiteFooter } from '#/components/site-footer';
import { type HeaderPanel, SiteHeader } from '#/components/site-header';
import { SiteTabBar } from '#/components/site-tab-bar';
import { getFooterLinks } from '#/content/content.functions';
import { getI18n } from '#/i18n/i18n.functions';

/**
 * Every storefront page lives under its locale (`/uk/…`, STF-01). The layout
 * loads the messages, network settings, category trees and stores of the
 * locale once; a segment that is not one of LOCALES is 404.
 */
export const Route = createFileRoute('/$locale')({
  loader: async ({ params }): Promise<LocaleData> => {
    const i18n = await getI18n({ data: { locale: params.locale } });
    // No catalog is loaded for an unknown locale: the root's untranslated
    // page renders it, not this route's.
    if (!i18n) throw notFound({ routeId: rootRouteId });
    const data = { locale: i18n.locale };
    const [taxonomies, stores, footerLinks] = await Promise.all([
      getTaxonomies({ data }),
      getActiveStores({ data }),
      getFooterLinks({ data }),
    ]);
    return { ...i18n, taxonomies, stores, footerLinks };
  },
  // All of it changes rarely; after 5 minutes a navigation reloads it, so a
  // renamed or new category, store or link reaches an open tab.
  staleTime: 5 * 60_000,
  head: ({ loaderData }) =>
    loaderData
      ? { meta: [{ title: translatorOf(loaderData)('meta.title') }] }
      : {},
  component: LocaleLayout,
  notFoundComponent: NotFoundPage,
});

function LocaleLayout() {
  const { pathname, href } = useLocation();
  useStoreMemory(Route.useLoaderData().stores);
  // The panel belongs to the address it was opened on, so any navigation
  // (a link, a search, Back) closes it.
  const [opened, setOpened] = useState<{ panel: HeaderPanel; href: string }>();
  const panel = opened?.href === href ? opened.panel : null;
  const setPanel = (next: HeaderPanel) => setOpened({ panel: next, href });

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader panel={panel} setPanel={setPanel} />
      <main className="page-column py-7 md:py-12">
        <Outlet />
      </main>
      <SiteFooter />
      <SiteTabBar
        pathname={pathname}
        searchOpen={panel === 'search'}
        onSearch={() => setPanel(panel === 'search' ? null : 'search')}
      />
    </div>
  );
}
