import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import type {
  OptionType,
  StoreOption,
  Taxonomy,
  UsableFilters,
} from '#/catalog/catalog.functions';
import { MAX_FILTER_IDS } from '#/catalog/catalog-paths';
import {
  NO_FILTERS,
  priceDigits,
  toggleCategory,
  toggleId,
} from '#/catalog/listing-filters';
import type { useListingFilters } from '#/catalog/use-listing-filters';
import { buttonClass } from './button-class';
import { ChevronIcon, SearchIcon } from './icons';

/** Keys of the groups of our own; the others are ids of trees and option types. */
const STORE_GROUP = 'store';
const PRICE_GROUP = 'price';

/** A group of checkboxes: a category tree (STF-11) or an option type. */
interface TickGroup {
  id: string;
  name: string;
  /** The filter it belongs to, also the name of its checkboxes. */
  field: 'categories' | 'options';
  /** `depth` is 1 for all but a subcategory. */
  values: { id: string; name: string; depth: number }[];
  chosen: number;
  toggle: (id: string, chosen: boolean) => void;
}

/** Indent of a subcategory by its depth; deeper ones stay at the last step. */
const INDENTS = ['', 'pl-7', 'pl-14'];

/**
 * The side panel of a listing (STF-09). Nothing to confirm: a choice applies
 * at once, a text after a pause. A value that finds no product is off, unless
 * it is chosen: then it must be possible to take it back.
 */
export function ListingFilters({
  state,
  trees,
  optionTypes,
  stores,
  usable,
}: {
  state: ReturnType<typeof useListingFilters>;
  trees: Taxonomy[];
  optionTypes: OptionType[];
  stores: StoreOption[];
  /** Null when unknown: every value is offered. */
  usable: UsableFilters | null;
}) {
  const t = useTranslations('listing');
  const { filters, choose, type, submit } = state;
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  // On a phone the panel is closed at first: open, it covers the products.
  const [open, setOpen] = useState(false);
  const openedBefore = useRef(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());

  const chosenIn = (field: TickGroup['field'], values: { id: string }[]) =>
    values.filter((value) => filters[field].includes(value.id)).length;
  // A group no product here has is left out; a chosen value keeps it.
  const treeGroups = trees
    .map((tree): TickGroup => ({
      id: tree.id,
      name: tree.name,
      field: 'categories',
      values: tree.taxons,
      chosen: chosenIn('categories', tree.taxons),
      toggle: (id, chosen) =>
        choose({
          categories: toggleCategory(filters.categories, tree, id, chosen),
        }),
    }))
    .filter(
      (group) =>
        group.chosen > 0 || usable?.taxonomyIds.includes(group.id) !== false,
    );
  const optionGroups = optionTypes
    .filter((type) => type.values.length)
    .map((type): TickGroup => ({
      id: type.id,
      name: type.name,
      field: 'options',
      values: type.values.map((value) => ({ ...value, depth: 1 })),
      chosen: chosenIn('options', type.values),
      toggle: (id, chosen) =>
        choose({ options: toggleId(filters.options, id, chosen) }),
    }))
    .filter(
      (group) =>
        group.chosen > 0 || usable?.optionTypeIds.includes(group.id) !== false,
    );
  const groups = [...treeGroups, ...optionGroups];
  const usableIds = {
    categories: usable && new Set(usable.taxonIds),
    options: usable && new Set(usable.optionValueIds),
  };
  const full = {
    categories: filters.categories.length >= MAX_FILTER_IDS,
    options: filters.options.length >= MAX_FILTER_IDS,
  };
  const priced = Boolean(filters.from || filters.to);
  const ticked = filters.categories.length + filters.options.length;
  const chosenCount = ticked + (filters.store ? 1 : 0) + (priced ? 1 : 0);
  const rangeId = `${formId}-range`;
  const range =
    usable?.priceMinText && usable.priceMaxText
      ? t('priceRange', { min: usable.priceMinText, max: usable.priceMaxText })
      : null;

  // A choice made before the page was hydrated is only in the DOM so far.
  useEffect(() => {
    if (!form.current) return;
    const data = new FormData(form.current);
    const q = String(data.get('q') ?? '');
    const categories = data.getAll('categories').map(String);
    const options = data.getAll('options').map(String);
    const store = String(data.get('store') ?? '') || undefined;
    const from = priceDigits(String(data.get('from') ?? ''));
    const to = priceDigits(String(data.get('to') ?? ''));
    const shown = new Set(groups.flatMap((g) => g.values.map((v) => v.id)));
    const touched = (now: string[], chosen: string[]) => {
      const known = chosen.filter((id) => shown.has(id));
      return (
        now.length !== known.length || now.some((id) => !known.includes(id))
      );
    };
    if (
      q !== filters.q ||
      store !== filters.store ||
      from !== filters.from ||
      to !== filters.to ||
      touched(categories, filters.categories) ||
      touched(options, filters.options)
    ) {
      // The store only when it was touched: it is remembered as a choice.
      choose({
        q,
        categories,
        options,
        from,
        to,
        ...(store !== filters.store && { store }),
      });
    }
    // Only once, against the state of the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function togglePanel() {
    // The button exists on a phone only, where open groups fill the screen.
    if (!openedBefore.current) {
      openedBefore.current = true;
      setFolded(
        new Set([
          ...(filters.store ? [] : [STORE_GROUP]),
          ...(priced ? [] : [PRICE_GROUP]),
          ...groups.filter((g) => !g.chosen).map((g) => g.id),
        ]),
      );
    }
    setOpen(!open);
  }

  const foldProps = (key: string) => ({
    open: !folded.has(key),
    onToggle: (isOpen: boolean) =>
      setFolded((current) => {
        if (current.has(key) !== isOpen) return current;
        const next = new Set(current);
        if (isOpen) next.delete(key);
        else next.add(key);
        return next;
      }),
  });

  const tickGroup = ({
    id,
    name,
    field,
    values,
    chosen,
    toggle,
  }: TickGroup) => (
    <FilterGroup key={id} title={name} chosen={chosen} {...foldProps(id)}>
      {values.map((value) => {
        const checked = filters[field].includes(value.id);
        const empty = usableIds[field]?.has(value.id) === false;
        const indent = INDENTS[Math.min(value.depth, INDENTS.length) - 1];
        return (
          <label key={value.id} className={`${rowClass} ${indent}`}>
            <input
              type="checkbox"
              name={field}
              value={value.id}
              checked={checked}
              disabled={(full[field] || empty) && !checked}
              onChange={(event) => toggle(value.id, event.target.checked)}
              className="check-box"
            />
            <span className="min-w-0 break-words">{value.name}</span>
          </label>
        );
      })}
    </FilterGroup>
  );

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={formId}
        onClick={togglePanel}
        className={`${buttonClass.plain} h-11 gap-2 md:hidden`}
      >
        {t('filters')}
        <ChosenCount count={chosenCount} />
        <ChevronIcon className={open ? 'rotate-180' : ''} />
      </button>
      <form
        ref={form}
        id={formId}
        aria-label={t('filters')}
        tabIndex={-1}
        // A reload must show the URL, not the ticks the browser remembers.
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className={`mt-3 rounded-card bg-white p-4 text-[15px] shadow-sm outline-none md:mt-0 md:block ${open ? '' : 'hidden'}`}
      >
        {/* With several text fields a browser needs a button for Enter. */}
        <button type="submit" hidden tabIndex={-1} />
        <div className="flex min-h-7 items-center justify-between gap-3">
          <h2 className="text-[17px] font-semibold">{t('filters')}</h2>
          {(filters.q || ticked > 0 || priced) && (
            <button
              type="button"
              onClick={() => {
                choose(NO_FILTERS);
                // The button disappears with the filters; the focus stays here.
                form.current?.focus({ preventScroll: true });
              }}
              className="py-1 text-blue underline underline-offset-2"
            >
              {t('reset')}
            </button>
          )}
        </div>
        <div className="relative mt-3 mb-4 text-stone">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
            <SearchIcon />
          </span>
          <input
            name="q"
            type="search"
            enterKeyHint="search"
            value={filters.q}
            onChange={(event) => type('q', event.target.value)}
            maxLength={100}
            aria-label={t('search')}
            placeholder={t('search')}
            className="h-11 w-full min-w-0 rounded-control border bg-white pr-3 pl-11 text-base text-ink placeholder:text-stone md:text-[15px]"
          />
        </div>
        {treeGroups.map(tickGroup)}
        {stores.length > 0 && (
          <FilterGroup
            title={t('store')}
            chosen={filters.store ? 1 : 0}
            {...foldProps(STORE_GROUP)}
          >
            {[{ id: '', name: t('allStores') }, ...stores].map((store) => {
              const checked = (filters.store ?? '') === store.id;
              const empty =
                store.id !== '' &&
                usable?.locationIds.includes(store.id) === false;
              return (
                <label key={store.id} className={rowClass}>
                  <input
                    type="radio"
                    name="store"
                    value={store.id}
                    checked={checked}
                    disabled={empty && !checked}
                    onChange={() => choose({ store: store.id || undefined })}
                    className="radio-dot"
                  />
                  <span className="min-w-0 break-words">{store.name}</span>
                </label>
              );
            })}
          </FilterGroup>
        )}
        {/* No products and no price to take back: nothing to choose from. */}
        {(priced || usable?.priceMin !== null) && (
          <FilterGroup
            title={t('price')}
            chosen={priced ? 1 : 0}
            {...foldProps(PRICE_GROUP)}
          >
            <div className="flex items-center gap-2 pt-1">
              {(['from', 'to'] as const).map((field) => (
                <input
                  key={field}
                  name={field}
                  type="text"
                  inputMode="numeric"
                  enterKeyHint="done"
                  value={filters[field]}
                  onChange={(event) =>
                    type(field, priceDigits(event.target.value))
                  }
                  aria-label={t(field === 'from' ? 'priceFrom' : 'priceTo')}
                  aria-describedby={range ? rangeId : undefined}
                  placeholder={t(field === 'from' ? 'from' : 'to')}
                  className="h-11 w-full min-w-0 rounded-control border bg-white px-3 text-base text-ink placeholder:text-stone md:text-[15px]"
                />
              ))}
            </div>
            {range && (
              <p id={rangeId} className="mt-2 text-sm text-stone">
                {range}
              </p>
            )}
          </FilterGroup>
        )}
        {optionGroups.map(tickGroup)}
        <p role="status" className="mt-3 text-sm text-stone empty:hidden">
          {full.categories || full.options
            ? t('limit', { max: MAX_FILTER_IDS })
            : null}
        </p>
      </form>
    </div>
  );
}

const rowClass =
  'flex min-h-11 cursor-pointer items-center gap-2.5 py-1 has-enabled:hover:text-blue has-disabled:cursor-default has-disabled:text-stone/60 md:min-h-9';

/** How many values are chosen; nothing for none. */
function ChosenCount({ count }: { count: number }) {
  const t = useTranslations('listing');
  if (!count) return null;
  return (
    <span className="h-[22px] min-w-[22px] rounded-full bg-sky-deep px-1.5 text-center text-[13px] leading-[22px] font-medium text-ink">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{t('chosen', { count })}</span>
    </span>
  );
}

/**
 * One group that folds. Native `details`: it works before the page is
 * hydrated and the browser's search finds a value in a folded group.
 */
function FilterGroup({
  title,
  chosen,
  open,
  onToggle,
  children,
}: {
  title: string;
  chosen: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
      className="group border-t border-line"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 break-words">{title}</span>
        <ChosenCount count={chosen} />
        <ChevronIcon className="ml-auto flex-none group-open:rotate-180" />
      </summary>
      {/* About eight and a half rows: the cut one shows that there are more. */}
      <div
        role="group"
        aria-label={title}
        className="-mx-1 max-h-[375px] overflow-y-auto px-1 pb-3 md:max-h-[306px]"
      >
        {children}
      </div>
    </details>
  );
}
