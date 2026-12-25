import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import { PhotoCards } from '#/sections/photo-cards';
import type { ArticleCard } from './articles.functions';

const TONES = ['sky', 'love', 'birthday'] as const;

/** Cards of articles; one written in another language is marked with it. */
export function ArticleCards({
  title,
  articles,
}: {
  title?: string;
  articles: readonly ArticleCard[];
}) {
  const { locale, defaultLocale } = localeRoute.useLoaderData();
  return (
    <PhotoCards
      title={title}
      cards={articles.map((article, index) => {
        const language = article.locale ?? defaultLocale;
        return {
          path: `/${locale}/blog/${article.slug}`,
          label: article.title,
          text: article.summary,
          photo: article.cover,
          tone: TONES[index % TONES.length],
          lang: language === locale ? undefined : language,
        };
      })}
    />
  );
}

/** A row of articles on the page of what they are about; nothing without them. */
export function ArticlesAbout({
  articles,
}: {
  articles: readonly ArticleCard[];
}) {
  const t = useTranslations('blog');
  return <ArticleCards title={t('about')} articles={articles} />;
}
