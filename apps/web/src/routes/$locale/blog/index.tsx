import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { getArticles, getTopics } from '#/content/articles.functions';
import { BlogPage } from '#/content/blog-page';
import { parseBlogSearch } from '#/content/blog-search';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/** Every article, the newest first (CNT-04). */
export const Route = createFileRoute('/$locale/blog/')({
  validateSearch: parseBlogSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { locale }, deps: { cursor } }) => {
    const [page, topics] = await Promise.all([
      getArticles({ data: { locale, cursor } }),
      getTopics({ data: { locale } }),
    ]);
    return { page, topics };
  },
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: '/blog',
      title: `${t('blog.title')} · ${t('meta.title')}`,
      description: t('blog.description'),
      noindex: !!match.search.cursor || !loaderData.page.items.length,
      structured: [
        breadcrumbData(
          site,
          { home: t('nav.home'), page: t('blog.title') },
          [],
        ),
      ],
    });
  },
  component: Blog,
});

function Blog() {
  const t = useTranslations('blog');
  const { page, topics } = Route.useLoaderData();
  return (
    <BlogPage
      title={t('title')}
      page={page}
      topics={topics}
      search={Route.useSearch()}
    />
  );
}
