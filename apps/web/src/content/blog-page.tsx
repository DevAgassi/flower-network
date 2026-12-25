import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { buttonClass } from '#/components/button-class';
import { SectionLink } from '#/sections/section-parts';
import { ArticleCards } from './article-cards';
import type { ArticlePage, Topics } from './articles.functions';
import type { BlogSearch } from './blog-search';

/** A list of articles: all of them, or those of a rubric or a tag. */
export function BlogPage({
  title,
  within,
  page,
  topics,
  rubric,
  search,
}: {
  title: string;
  /** Name of the rubric or tag for the breadcrumbs; absent for all articles. */
  within?: string;
  page: ArticlePage;
  topics: Topics;
  /** Address of the open rubric. */
  rubric?: string;
  search: BlogSearch;
}) {
  const t = useTranslations('blog');
  const { locale } = localeRoute.useLoaderData();
  const blog = `/${locale}/blog`;
  return (
    <div className="card-page">
      <Breadcrumbs
        steps={
          within
            ? [
                { id: 'blog', name: t('title'), link: { path: blog } },
                { id: 'topic', name: within },
              ]
            : [{ id: 'blog', name: t('title') }]
        }
      />
      <h1 className="page-title mt-3.5 mb-3.5 break-words md:mt-[18px] md:mb-[18px]">
        {title}
      </h1>
      {topics.rubrics.length > 0 && (
        <nav aria-label={t('rubrics')} className="mb-3.5 md:mb-6">
          <ul className="swipe-row -mx-4 gap-2 px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
            {within && (
              <li className="flex-none">
                <SectionLink
                  link={{ path: blog }}
                  className={`${buttonClass.plain} h-11`}
                >
                  {t('all')}
                </SectionLink>
              </li>
            )}
            {topics.rubrics
              .filter(({ slug }) => slug !== rubric)
              .map(({ slug, name }) => (
                <li key={slug} className="flex-none">
                  <SectionLink
                    link={{ path: `${blog}/rubric/${slug}` }}
                    className={`${buttonClass.plain} h-11`}
                  >
                    {name}
                  </SectionLink>
                </li>
              ))}
          </ul>
        </nav>
      )}
      {page.items.length ? (
        <ArticleCards articles={page.items} />
      ) : (
        <p className="text-stone">{t('empty')}</p>
      )}
      <Paging nextCursor={page.nextCursor} search={search} />
    </div>
  );
}

function Paging({
  nextCursor,
  search,
}: {
  nextCursor: string | null;
  search: BlogSearch;
}) {
  const t = useTranslations('listing');
  if (!search.cursor && !nextCursor) return null;
  const className = `${buttonClass.plain} h-11 md:min-w-60`;
  return (
    <nav
      aria-label={t('paging')}
      className="mt-6 flex flex-col justify-center gap-2.5 md:mt-8 md:flex-row"
    >
      {search.cursor && (
        <Link to="." search={{}} className={className}>
          {t('first')}
        </Link>
      )}
      {nextCursor && (
        <Link to="." search={{ cursor: nextCursor }} className={className}>
          {t('next')}
        </Link>
      )}
    </nav>
  );
}
