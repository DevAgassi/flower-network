import { createFileRoute, notFound } from '@tanstack/react-router';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { getArticles, getTopics } from '#/content/articles.functions';
import { BlogPage } from '#/content/blog-page';
import { parseBlogSearch } from '#/content/blog-search';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/** Articles of one rubric; 404 when it has none (CNT-04). */
export const Route = createFileRoute('/$locale/blog/rubric/$rubric')({
  validateSearch: parseBlogSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { locale, rubric: slug }, deps: { cursor } }) => {
    const topics = await getTopics({ data: { locale } });
    const rubric = topics.rubrics.find((topic) => topic.slug === slug);
    if (!rubric) throw notFound();
    const page = await getArticles({
      data: { locale, cursor, rubric: rubric.slug },
    });
    return { page, topics, rubric };
  },
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    const { rubric } = loaderData;
    return seoHead(site, {
      path: `/blog/rubric/${rubric.slug}`,
      title: `${rubric.name} · ${t('blog.title')} · ${t('meta.title')}`,
      noindex: !!match.search.cursor,
      structured: [
        breadcrumbData(site, { home: t('nav.home'), page: rubric.name }, [
          {
            name: t('blog.title'),
            link: { path: `/${data.locale}/blog` },
          },
        ]),
      ],
    });
  },
  component: Rubric,
  notFoundComponent: NotFoundPage,
});

function Rubric() {
  const { page, topics, rubric } = Route.useLoaderData();
  return (
    <BlogPage
      title={rubric.name}
      within={rubric.name}
      rubric={rubric.slug}
      page={page}
      topics={topics}
      search={Route.useSearch()}
    />
  );
}
