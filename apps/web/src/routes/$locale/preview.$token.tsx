import { createFileRoute, notFound } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { ContentArticle } from '#/content/content-article';
import { getPagePreview } from '#/content/content.functions';
import { seoHead } from '#/seo/seo';

/**
 * The draft of a content page behind a secret link (CNT-02). Never indexed,
 * and `head` names no address, so the token does not leak through it.
 */
export const Route = createFileRoute('/$locale/preview/$token')({
  loader: async ({ params: { locale, token } }) => {
    const page = await getPagePreview({ data: { locale, token } });
    if (!page) throw notFound();
    return page;
  },
  head: ({ matches, loaderData: page }) => {
    const data = localeDataOf(matches);
    if (!data || !page) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${page.seoTitle || page.title} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: Preview,
  notFoundComponent: NotFoundPage,
});

function Preview() {
  const t = useTranslations('contentPage');
  const page = Route.useLoaderData();
  return (
    <div className="card-page">
      <p role="note" className="mt-3.5 text-[15px] text-stone">
        {t('preview')}
      </p>
      <ContentArticle page={page} />
    </div>
  );
}
