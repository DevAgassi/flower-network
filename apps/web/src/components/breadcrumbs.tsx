import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import { type PageLink, SectionLink } from '#/sections/section-parts';

export interface BreadcrumbStep {
  /** Unique among the steps. */
  id: string;
  name: string;
  /** Absent for the page itself. */
  link?: PageLink;
}

/** The way from the home page to this one; the home page is added here. */
export function Breadcrumbs({
  steps,
  className = '',
}: {
  steps: BreadcrumbStep[];
  className?: string;
}) {
  const t = useTranslations('nav');
  const { locale } = localeRoute.useLoaderData();
  return (
    <nav
      aria-label={t('breadcrumbs')}
      className={`text-sm text-stone ${className}`}
    >
      <ol className="flex flex-wrap gap-x-2 gap-y-1">
        <li>
          <SectionLink link={{ path: `/${locale}` }}>{t('home')}</SectionLink>
        </li>
        {steps.map(({ id, name, link }) => (
          <li key={id} className="flex min-w-0 gap-x-2">
            <span aria-hidden="true">/</span>
            {link ? (
              <SectionLink link={link} className="min-w-0 break-words">
                {name}
              </SectionLink>
            ) : (
              <span aria-current="page" className="min-w-0 break-words">
                {name}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
