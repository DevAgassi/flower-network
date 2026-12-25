import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { buttonClass } from '#/components/button-class';
import type { BlogSearch } from './blog-search';

/** "To the first page" and "Next" under a list that is read by a cursor. */
export function ListPaging({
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
