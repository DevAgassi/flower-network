import { createFileRoute } from '@tanstack/react-router';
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
import { getHolidays, type Holiday } from '#/content/holidays.functions';
import { SectionLink } from '#/sections/section-parts';
import { seoHead } from '#/seo/seo';
import { breadcrumbData } from '#/seo/structured-data';

/** When flowers are given: the holidays of the next twelve months (CNT-05). */
export const Route = createFileRoute('/$locale/holidays')({
  loader: ({ params: { locale } }) => getHolidays({ data: { locale } }),
  head: ({ matches, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: '/holidays',
      title: `${t('holidays.title')} · ${t('meta.title')}`,
      description: t('holidays.lead'),
      noindex: !loaderData.length,
      structured: [
        breadcrumbData(
          site,
          { home: t('nav.home'), page: t('holidays.title') },
          [],
        ),
      ],
    });
  },
  component: Holidays,
});

function Holidays() {
  const t = useTranslations('holidays');
  const months = Route.useLoaderData();
  return (
    <div className="card-page">
      <Breadcrumbs steps={[{ id: 'holidays', name: t('title') }]} />
      <h1 className="page-title mt-3.5 md:mt-[18px]">{t('title')}</h1>
      <p className="mt-3.5 max-w-xl text-stone">{t('lead')}</p>
      {months.length === 0 && <p className="mt-6">{t('empty')}</p>}
      {months.map(({ id, name, holidays }) => (
        <section key={id} aria-labelledby={`month-${id}`} className="mt-8">
          <h2 id={`month-${id}`} className="section-title">
            {name}
          </h2>
          <ul className="mt-3.5 flex flex-col gap-6">
            {holidays.map((holiday) => (
              <li key={holiday.id}>
                <HolidayCard holiday={holiday} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function HolidayCard({ holiday }: { holiday: Holiday & { dayText: string } }) {
  const t = useTranslations('holidays');
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const { name, date, dayText, description, taxonId, article } = holiday;
  const [category] = taxonLinks(taxonomies, taxonId ? [taxonId] : [], locale);
  return (
    <article className="max-w-2xl">
      <time dateTime={date} className="text-[15px] text-stone">
        {dayText}
      </time>
      <h3 className="mt-1 text-lg font-medium">{name}</h3>
      {description && <p className="mt-1">{description}</p>}
      {(category || article) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2.5">
          {category && (
            <SectionLink
              link={{ path: category.path }}
              className={`${buttonClass.plain} h-11`}
              aria-label={t('chooseFor', {
                category: category.label,
                holiday: name,
              })}
            >
              {category.label}
            </SectionLink>
          )}
          {article && (
            <SectionLink
              link={{ path: `/${locale}/blog/${article.slug}` }}
              className="underline underline-offset-4"
            >
              {article.title}
            </SectionLink>
          )}
        </div>
      )}
    </article>
  );
}
