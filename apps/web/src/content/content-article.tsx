import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import type { ContentPage } from './content.functions';
import { ContentSections } from './content-sections';

/**
 * The title and the sections of what staff wrote, marked with the language it
 * is really in: a page without a version in the visitor's one is shown in the
 * default language and says so.
 */
export function ContentArticle({
  page,
  children,
}: {
  page: Pick<ContentPage, 'title' | 'locale' | 'sections'>;
  /** Shown between the title and the sections. */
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
        <h1 className="page-title mt-3.5 mb-6 md:mt-[18px] md:mb-10">
          {page.title}
        </h1>
        {children}
        <ContentSections sections={page.sections} />
      </div>
    </>
  );
}
