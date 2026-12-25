import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { parseBlogSearch } from '#/content/blog-search';
import { ListPaging } from '#/content/list-paging';
import { getNews, type NewsCard } from '#/content/news.functions';
import { CoverPhoto, SectionLink } from '#/sections/section-parts';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/** News of the network, the newest first (CNT-06). */
export const Route = createFileRoute('/$locale/news/')({
  validateSearch: parseBlogSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ params: { locale }, deps: { cursor } }) =>
    getNews({ data: { locale, cursor } }),
  head: ({ matches, match, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: '/news',
      title: `${t('news.title')} · ${t('meta.title')}`,
      description: t('news.description'),
      noindex: !!match.search.cursor || !loaderData.items.length,
      structured: [
        breadcrumbData(
          site,
          { home: t('nav.home'), page: t('news.title') },
          [],
        ),
      ],
    });
  },
  component: News,
});

function News() {
  const t = useTranslations('news');
  const { items, nextCursor } = Route.useLoaderData();
  return (
    <div className="card-page">
      <Breadcrumbs steps={[{ id: 'news', name: t('title') }]} />
      <h1 className="page-title mt-3.5 mb-6 md:mt-[18px] md:mb-10">
        {t('title')}
      </h1>
      {items.length ? (
        <ul className="flex max-w-3xl flex-col gap-10">
          {items.map((item) => (
            <li key={item.slug}>
              <Card item={item} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-stone">{t('empty')}</p>
      )}
      <ListPaging nextCursor={nextCursor} search={Route.useSearch()} />
    </div>
  );
}

function Card({ item }: { item: NewsCard }) {
  const { locale, defaultLocale } = localeRoute.useLoaderData();
  // News without a version in the visitor's language is in the default one.
  const language = item.locale ?? defaultLocale;
  return (
    <article className="flex flex-col gap-3.5 md:flex-row md:gap-6">
      {item.cover && (
        <div className="relative aspect-video flex-none overflow-hidden rounded-panel md:w-60">
          <CoverPhoto photo={item.cover} />
        </div>
      )}
      <div className="min-w-0">
        <time
          dateTime={item.publishedAt}
          className="block text-[15px] text-stone"
        >
          {item.publishedText}
        </time>
        <div lang={language === locale ? undefined : language}>
          <h2 className="mt-1 text-lg font-medium break-words">
            <SectionLink
              link={{ path: `/${locale}/news/${item.slug}` }}
              className="underline-offset-4 hover:underline"
            >
              {item.title}
            </SectionLink>
          </h2>
          {item.summary && <p className="mt-1 break-words">{item.summary}</p>}
        </div>
      </div>
    </article>
  );
}
