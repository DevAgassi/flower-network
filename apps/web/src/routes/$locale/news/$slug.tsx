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
import { ContentArticle } from '#/content/content-article';
import { getNewsItem } from '#/content/news.functions';
import { seoHead } from '#/seo/seo';
import { articleData, breadcrumbData } from '#/seo/structured-data';

/** One news item: `/{locale}/news/{slug}` (CNT-06); 404 when it is not live. */
export const Route = createFileRoute('/$locale/news/$slug')({
  loader: async ({ params: { locale, slug } }) => {
    const item = await getNewsItem({ data: { locale, slug } });
    if (!item) throw notFound();
    return item;
  },
  head: ({ matches, loaderData: item }) => {
    const data = localeDataOf(matches);
    if (!data || !item) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: `/news/${item.slug}`,
      title: `${item.seoTitle || item.title} · ${t('meta.title')}`,
      description: item.seoDescription || item.summary,
      image: item.image,
      locales: item.locales,
      type: 'article',
      structured: [
        articleData(site, item, t('nav.brand'), 'news'),
        breadcrumbData(site, { home: t('nav.home'), page: item.title }, [
          { name: t('news.title'), link: { path: `/${data.locale}/news` } },
        ]),
      ],
    });
  },
  component: NewsItemPage,
  notFoundComponent: NotFoundPage,
});

function NewsItemPage() {
  const t = useTranslations('news');
  const item = Route.useLoaderData();
  const { locale } = localeRoute.useLoaderData();
  return (
    <div className="card-page">
      <Breadcrumbs
        steps={[
          { id: 'news', name: t('title'), link: { path: `/${locale}/news` } },
          { id: item.slug, name: item.title },
        ]}
      />
      <article>
        <ContentArticle page={item}>
          <p className="-mt-3 mb-6 text-[15px] text-stone md:-mt-6 md:mb-8">
            <time dateTime={item.publishedAt}>{item.publishedText}</time>
          </p>
        </ContentArticle>
      </article>
    </div>
  );
}
