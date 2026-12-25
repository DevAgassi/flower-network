import { useTranslations } from 'use-intl';
import type {
  OptionType,
  StoreOption,
  Taxonomy,
  UsableFilters,
} from '#/catalog/catalog.functions';
import { type ListingSearch, activeStoreId } from '#/catalog/catalog-paths';
import type { ListingFilters } from '#/catalog/listing-filters';
import type { useListingFilters } from '#/catalog/use-listing-filters';
import { SmallCloseIcon } from './icons';

interface Chip {
  id: string;
  text: string;
  /** What `choose` gets to take the filter back. */
  without: Partial<ListingFilters>;
}

/**
 * The filters of the products on the page, each with its own way back. They
 * follow the URL, so a text being typed adds none; one that is taken back
 * goes at once, before the products come.
 */
export function ListingChips({
  search,
  state: { filters, choose },
  trees,
  optionTypes,
  stores,
  usable,
  onRemoved,
}: {
  search: ListingSearch;
  state: ReturnType<typeof useListingFilters>;
  trees: Taxonomy[];
  optionTypes: OptionType[];
  stores: StoreOption[];
  usable: UsableFilters | null;
  /** The button that had the focus is gone. */
  onRemoved: () => void;
}) {
  const t = useTranslations('listing');

  const chips: Chip[] = [];
  if (search.q && filters.q) {
    chips.push({
      id: 'q',
      text: t('quoted', { q: search.q }),
      without: { q: '' },
    });
  }
  const ticks = [
    ['categories', trees.flatMap((tree) => tree.taxons)],
    ['options', optionTypes.flatMap((type) => type.values)],
  ] as const;
  for (const [field, values] of ticks) {
    const applied = search[field]?.split(',') ?? [];
    for (const { id, name } of values) {
      if (!applied.includes(id) || !filters[field].includes(id)) continue;
      chips.push({
        id,
        text: name,
        without: { [field]: filters[field].filter((other) => other !== id) },
      });
    }
  }
  const store = stores.find(
    ({ id }) =>
      id === activeStoreId(search.store, stores) && id === filters.store,
  );
  if (store) {
    chips.push({
      id: 'store',
      text: store.name,
      without: { store: undefined },
    });
  }
  if ((search.from || search.to) && (filters.from || filters.to)) {
    const from = usable?.chosenFromText ?? search.from;
    const to = usable?.chosenToText ?? search.to;
    chips.push({
      id: 'price',
      text: t('chosenPrice', {
        ends: from ? (to ? 'both' : 'from') : 'to',
        from: String(from ?? ''),
        to: String(to ?? ''),
      }),
      without: { from: '', to: '' },
    });
  }
  if (!chips.length) return null;

  return (
    <ul
      aria-label={t('chosenFilters')}
      className="swipe-row -mx-4 gap-2 px-4 py-0.5 lg:mx-0 lg:flex-wrap lg:px-0"
    >
      {chips.map(({ id, text, without }) => (
        <li key={id} className="flex-none lg:max-w-full lg:flex-initial">
          <button
            type="button"
            aria-label={t('removeFilter', { name: text })}
            onClick={() => {
              choose(without);
              onRemoved();
            }}
            className="flex h-11 max-w-full items-center gap-1.5 rounded-control bg-sky-deep pr-2.5 pl-3.5 text-[15px] whitespace-nowrap -outline-offset-2 max-lg:max-w-[80vw]"
          >
            <span className="min-w-0 truncate">{text}</span>
            <SmallCloseIcon className="size-4 flex-none" />
          </button>
        </li>
      ))}
    </ul>
  );
}
