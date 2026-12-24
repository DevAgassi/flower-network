import { useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { LISTING_SORTS, listingSort } from '#/catalog/catalog-paths';
import type { useListingFilters } from '#/catalog/use-listing-filters';

/** The order of the products (STF-10); a choice applies at once. */
export function ListingSort({
  state: { filters, choose },
}: {
  state: ReturnType<typeof useListingFilters>;
}) {
  const t = useTranslations('listing');
  const select = useRef<HTMLSelectElement>(null);

  // A choice made before the page was hydrated is only in the DOM so far.
  useEffect(() => {
    const sort = listingSort(select.current?.value);
    if (sort !== filters.sort) choose({ sort });
    // Only once, against the state of the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <label className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px] md:justify-end">
      <span className="text-stone">{t('sort')}</span>
      <select
        ref={select}
        value={filters.sort ?? 'newest'}
        onChange={(event) => choose({ sort: listingSort(event.target.value) })}
        // A reload must show the URL, not what the browser remembers.
        autoComplete="off"
        className="h-11 min-w-0 rounded-control border px-3 text-base text-ink md:text-[15px]"
      >
        {(['newest', ...LISTING_SORTS] as const).map((sort) => (
          <option key={sort} value={sort}>
            {t(`sorts.${sort}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
