import { createFileRoute, notFound } from '@tanstack/react-router';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { NotFoundPage } from '#/components/not-found-page';
import { ContentArticle } from '#/content/content-article';
import { getContentPage } from '#/content/content.functions';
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
  const page = Route.useLoaderData();
  return (
    <div className="card-page">
      <Breadcrumbs steps={[{ id: page.slug, name: page.title }]} />
      <ContentArticle page={page} />
    </div>
  );
}
