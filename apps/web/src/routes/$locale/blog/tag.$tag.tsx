import { createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { getArticles, getTopics } from '#/content/articles.functions';
import { BlogPage } from '#/content/blog-page';
import { INDEXED_TAG_ARTICLES, parseBlogSearch } from '#/content/blog-search';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/**
 * Articles with one tag; 404 when there are none. Search engines are asked
 * to skip a tag of a few articles (CNT-04).
 */
export const Route = createFileRoute('/$locale/blog/tag/$tag')({
  validateSearch: parseBlogSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { locale, tag: slug }, deps: { cursor } }) => {
    const topics = await getTopics({ data: { locale } });
    const tag = topics.tags.find((topic) => topic.slug === slug);
    if (!tag) throw notFound();
    const page = await getArticles({ data: { locale, cursor, tag: tag.slug } });
    return { page, topics, tag };
  },
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    const { tag } = loaderData;
    return seoHead(site, {
      path: `/blog/tag/${tag.slug}`,
      title: `${t('blog.tag', { name: tag.name })} · ${t('meta.title')}`,
      noindex: !!match.search.cursor || tag.articles < INDEXED_TAG_ARTICLES,
      structured: [
        breadcrumbData(site, { home: t('nav.home'), page: tag.name }, [
          {
            name: t('blog.title'),
            link: { path: `/${data.locale}/blog` },
          },
        ]),
      ],
    });
  },
  component: Tag,
  notFoundComponent: NotFoundPage,
});

function Tag() {
  const t = useTranslations('blog');
  const { page, topics, tag } = Route.useLoaderData();
  return (
    <BlogPage
      title={t('tag', { name: tag.name })}
      within={tag.name}
      page={page}
      topics={topics}
      search={Route.useSearch()}
    />
  );
}
