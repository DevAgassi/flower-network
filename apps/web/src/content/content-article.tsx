import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import { CoverPhoto } from '#/sections/section-parts';
import type { ContentPage } from './content-section';
import { ContentSections } from './content-sections';

/**
 * The title and the sections of what staff wrote, marked with the language it
 * is really in: a page without a version in the visitor's one is shown in the
 * default language and says so. An article also has a summary and a cover.
 */
export function ContentArticle({
  page,
  children,
}: {
  page: Pick<
    ContentPage,
    'title' | 'summary' | 'cover' | 'locale' | 'sections'
  >;
  /** Shown under the title, in the language of the visitor. */
  children?: ReactNode;
}) {
  const t = useTranslations('contentPage');
  const { locale, defaultLocale } = localeRoute.useLoaderData();
  const language = page.locale ?? defaultLocale;
  return (
    <>
      {language !== locale && (
        <p className="mt-3.5 text-[15px] text-stone">{t('otherLanguage')}</p>
      )}
      <div lang={language === locale ? undefined : language}>
        <h1 className="page-title mt-3.5 mb-6 break-words md:mt-[18px] md:mb-10">
          {page.title}
        </h1>
        {children && <div lang={locale}>{children}</div>}
        {page.summary && (
          <p className="mb-6 max-w-[720px] text-lg break-words text-stone md:mb-10 lg:text-xl">
            {page.summary}
          </p>
        )}
        {page.cover && (
          <div className="relative mb-10 aspect-video overflow-hidden rounded-panel md:mb-14 md:aspect-[21/9]">
            <CoverPhoto photo={page.cover} eager />
          </div>
        )}
        <ContentSections sections={page.sections} />
      </div>
    </>
  );
}
