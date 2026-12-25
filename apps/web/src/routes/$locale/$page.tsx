import { createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { NotFoundPage } from '#/components/not-found-page';
import { getContentPage } from '#/content/content.functions';
import { ContentSections } from '#/content/content-sections';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/**
 * A page staff made (CNT-01): `/{locale}/{slug}`. A page of the storefront
 * (`/cart`) wins, and no content page can take its name; an address of two
 * and more parts is a category (`$.tsx`).
 */
export const Route = createFileRoute('/$locale/$page')({
  loader: async ({ params: { locale, page: slug } }) => {
    const page = await getContentPage({ data: { locale, slug } });
    if (!page) throw notFound();
    return page;
  },
  head: ({ matches, loaderData: page }) => {
    const data = localeDataOf(matches);
    if (!data || !page) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: `/${page.slug}`,
      title: `${page.seoTitle || page.title} · ${t('meta.title')}`,
      description: page.seoDescription,
      image: page.image,
      locales: page.locales,
      structured: [
        breadcrumbData(site, { home: t('nav.home'), page: page.title }, []),
      ],
    });
  },
  component: Content,
  notFoundComponent: NotFoundPage,
});

function Content() {
  const t = useTranslations('contentPage');
  const { locale, defaultLocale } = localeRoute.useLoaderData();
  const page = Route.useLoaderData();
  const language = page.locale ?? defaultLocale;
  return (
    <div className="card-page">
      <Breadcrumbs steps={[{ id: page.slug, name: page.title }]} />
      {language !== locale && (
        <p className="mt-3.5 text-[15px] text-stone">{t('otherLanguage')}</p>
      )}
      <div lang={language === locale ? undefined : language}>
        <h1 className="page-title mt-3.5 mb-6 md:mt-[18px] md:mb-10">
          {page.title}
        </h1>
        <ContentSections sections={page.sections} />
      </div>
    </div>
  );
}
