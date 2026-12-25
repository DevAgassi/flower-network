import { createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { taxonLinks } from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { buttonClass } from '#/components/button-class';
import { NotFoundPage } from '#/components/not-found-page';
import { getArticle } from '#/content/articles.functions';
import { ContentArticle } from '#/content/content-article';
import { ProductRow } from '#/sections/product-row';
import { type LabelledLink, SectionLink } from '#/sections/section-parts';
import { seoHead } from '#/seo/seo';
import { articleData, breadcrumbData } from '#/seo/structured-data';

/** An article: `/{locale}/blog/{slug}` (CNT-04); 404 when it is not live. */
export const Route = createFileRoute('/$locale/blog/$slug')({
  loader: async ({ params: { locale, slug } }) => {
    const article = await getArticle({ data: { locale, slug } });
    if (!article) throw notFound();
    return article;
  },
  head: ({ matches, loaderData: article }) => {
    const data = localeDataOf(matches);
    if (!data || !article) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: `/blog/${article.slug}`,
      title: `${article.seoTitle || article.title} · ${t('meta.title')}`,
      description: article.seoDescription || article.summary,
      image: article.image,
      locales: article.locales,
      type: 'article',
      structured: [
        articleData(site, article, t('nav.brand')),
        breadcrumbData(site, { home: t('nav.home'), page: article.title }, [
          {
            name: t('blog.title'),
            link: { path: `/${data.locale}/blog` },
          },
          {
            name: article.rubric.name,
            link: {
              path: `/${data.locale}/blog/rubric/${article.rubric.slug}`,
            },
          },
        ]),
      ],
    });
  },
  component: ArticlePage,
  notFoundComponent: NotFoundPage,
});

function ArticlePage() {
  const t = useTranslations('blog');
  const article = Route.useLoaderData();
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const blog = `/${locale}/blog`;
  const rubric = {
    path: `${blog}/rubric/${article.rubric.slug}`,
    label: article.rubric.name,
  };
  return (
    <div className="card-page">
      <Breadcrumbs
        steps={[
          { id: 'blog', name: t('title'), link: { path: blog } },
          { id: 'rubric', name: rubric.label, link: rubric },
          { id: article.slug, name: article.title },
        ]}
      />
      <article>
        <ContentArticle page={article}>
          <p className="-mt-3 mb-6 text-[15px] text-stone md:-mt-6 md:mb-8">
            <time dateTime={article.publishedAt}>{article.publishedText}</time>
          </p>
        </ContentArticle>
      </article>
      <div className="mt-14 flex flex-col gap-10 md:mt-24 md:gap-14">
        <ProductRow title={t('products')} products={article.products} />
        <Links
          title={t('categories')}
          links={taxonLinks(taxonomies, article.taxonIds, locale)}
        />
        <Links
          title={t('tags')}
          links={article.tags.map(({ slug, name }) => ({
            path: `${blog}/tag/${slug}`,
            label: name,
          }))}
        />
      </div>
    </div>
  );
}

/** What the article is about, as links; nothing without them. */
function Links({ title, links }: { title: string; links: LabelledLink[] }) {
  if (!links.length) return null;
  return (
    <nav aria-label={title} className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-stone">{title}</span>
      <ul className="contents">
        {links.map((link) => (
          <li key={link.path}>
            <SectionLink link={link} className={`${buttonClass.plain} h-11`}>
              {link.label}
            </SectionLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
