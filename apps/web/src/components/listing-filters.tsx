import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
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
import { ChevronIcon, CloseIcon } from './icons';

/** Keys of the groups of our own; the others are ids of trees and option types. */
const STORE_GROUP = 'store';
const PRICE_GROUP = 'price';

/** From here on the panel stands next to the products (`lg`). */
const WIDE = '(width >= 64rem)';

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
const INDENTS = ['', 'pl-[30px]', 'pl-[60px]'];

/** What the page around the panel can do with it. */
export interface FilterPanel {
  /** Covers a narrow screen with the panel. */
  open: () => void;
}

const productsById = (values: { id: string; products: number }[]) =>
  new Map(values.map(({ id, products }) => [id, products]));

/**
 * The filters of a listing (STF-09): next to the products on a computer, a
 * modal dialog on a narrow screen. Nothing to confirm: a choice applies at
 * once, a text after a pause. A value that finds no product is off, unless it
 * is chosen: then it must be possible to take it back.
 *
 * One `dialog` element does both: on a wide screen CSS shows it unopened, as a
 * part of the page. So the form is the same one, with whatever was typed in it
 * before the page was hydrated.
 */
export function ListingFilters({
  ref,
  state,
  trees,
  optionTypes,
  stores,
  usable,
}: {
  ref: Ref<FilterPanel>;
  state: ReturnType<typeof useListingFilters>;
  trees: Taxonomy[];
  optionTypes: OptionType[];
  stores: StoreOption[];
  /** Null when unknown: every value is offered, without its number. */
  usable: UsableFilters | null;
}) {
  const t = useTranslations('listing');
  const { filters, choose, type, submit } = state;
  const titleId = useId();
  const rangeId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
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
  const products = usable && {
    categories: productsById(usable.taxons),
    options: productsById(usable.optionValues),
    // The radio button without a value: all stores.
    stores: productsById([
      { id: '', products: usable.totalInAllStores },
      ...usable.locations,
    ]),
  };
  const full = {
    categories: filters.categories.length >= MAX_FILTER_IDS,
    options: filters.options.length >= MAX_FILTER_IDS,
  };
  const priced = Boolean(filters.from || filters.to);
  const resettable = Boolean(
    filters.q || filters.categories.length || filters.options.length || priced,
  );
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

  // A turned tablet: the panel has its place next to the products again.
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    const close = () => {
      if (wide.matches) dialog.current?.close();
    };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  useImperativeHandle(ref, () => ({
    open() {
      if (dialog.current?.open) return;
      // On a narrow screen the open groups would be a long way to scroll.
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
      dialog.current?.showModal();
      // Not a field: it would open the keyboard over the groups.
      form.current?.focus();
    },
  }));

  const reset = () => {
    choose(NO_FILTERS);
    // The button goes with the filters; the focus stays here.
    form.current?.focus({ preventScroll: true });
  };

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
        const count = products && (products[field].get(value.id) ?? 0);
        const indent = INDENTS[Math.min(value.depth, INDENTS.length) - 1];
        return (
          <label key={value.id} className={`${rowClass} ${indent}`}>
            <input
              type="checkbox"
              name={field}
              value={value.id}
              checked={checked}
              disabled={(full[field] || count === 0) && !checked}
              onChange={(event) => toggle(value.id, event.target.checked)}
              className="check-box"
            />
            <span className="min-w-0 grow break-words">{value.name}</span>
            <ProductCount count={count} />
          </label>
        );
      })}
    </FilterGroup>
  );

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="text-[15px] text-ink max-lg:m-0 max-lg:h-dvh max-lg:max-h-none max-lg:w-full max-lg:max-w-none max-lg:bg-white lg:static lg:block lg:w-auto lg:rounded-card lg:bg-white lg:shadow-md"
    >
      <form
        ref={form}
        aria-labelledby={titleId}
        tabIndex={-1}
        // A reload must show the URL, not the ticks the browser remembers.
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="outline-none max-lg:flex max-lg:h-full max-lg:flex-col lg:px-5 lg:pt-5 lg:pb-1.5"
      >
        {/* With several text fields a browser needs a button for Enter. */}
        <button type="submit" hidden tabIndex={-1} />
        <div className="flex flex-none items-center justify-between gap-3 max-lg:h-[60px] max-lg:border-b max-lg:border-line max-lg:pr-2 max-lg:pl-4 lg:min-h-11">
          <h2 id={titleId} className="card-title lg:text-xl">
            {t('filters')}
          </h2>
          {resettable && (
            <button
              type="button"
              onClick={reset}
              className="text-action min-h-11 max-lg:hidden"
            >
              {t('reset')}
            </button>
          )}
          <button
            type="button"
            aria-label={t('closeFilters')}
            onClick={() => dialog.current?.close()}
            className="flex size-11 items-center justify-center lg:hidden"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="max-lg:min-h-0 max-lg:grow max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:p-4">
          <label className="block pb-[18px] lg:pt-2">
            <span className="mb-1.5 block text-sm text-stone">
              {t('search')}
            </span>
            <input
              name="q"
              type="search"
              enterKeyHint="search"
              value={filters.q}
              onChange={(event) => type('q', event.target.value)}
              maxLength={100}
              className="form-field"
            />
          </label>
          {treeGroups.map(tickGroup)}
          {stores.length > 0 && (
            <FilterGroup
              title={t('store')}
              chosen={filters.store ? 1 : 0}
              {...foldProps(STORE_GROUP)}
            >
              {[{ id: '', name: t('allStores') }, ...stores].map((store) => {
                const checked = (filters.store ?? '') === store.id;
                const count = products && (products.stores.get(store.id) ?? 0);
                return (
                  <label key={store.id} className={rowClass}>
                    <input
                      type="radio"
                      name="store"
                      value={store.id}
                      checked={checked}
                      // "All stores" is always there to go back to.
                      disabled={count === 0 && !checked && store.id !== ''}
                      onChange={() => choose({ store: store.id || undefined })}
                      className="radio-dot"
                    />
                    <span className="min-w-0 grow break-words">
                      {store.name}
                    </span>
                    <ProductCount count={count} />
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
              <div className="grid grid-cols-2 gap-2.5">
                {(['from', 'to'] as const).map((field) => (
                  <label key={field} className="block min-w-0">
                    <span className="mb-1.5 block text-sm text-stone">
                      {t(field)}
                    </span>
                    <input
                      name={field}
                      type="text"
                      inputMode="numeric"
                      enterKeyHint="done"
                      value={filters[field]}
                      onChange={(event) =>
                        type(field, priceDigits(event.target.value))
                      }
                      aria-describedby={range ? rangeId : undefined}
                      className="form-field"
                    />
                  </label>
                ))}
              </div>
              {range && (
                <p id={rangeId} className="mt-2.5 text-sm text-stone">
                  {range}
                </p>
              )}
            </FilterGroup>
          )}
          {optionGroups.map(tickGroup)}
          <p role="status" className="py-3 text-sm text-stone empty:hidden">
            {full.categories || full.options
              ? t('limit', { max: MAX_FILTER_IDS })
              : null}
          </p>
        </div>
        <div className="grid flex-none grid-cols-[auto_minmax(0,1fr)] gap-2.5 border-t border-line px-4 pt-2.5 pb-[calc(10px+env(safe-area-inset-bottom))] shadow-bar lg:hidden">
          <button
            type="button"
            disabled={!resettable}
            onClick={reset}
            className={`${buttonClass.plain} h-[54px]`}
          >
            {t('reset')}
          </button>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className={`${buttonClass.buy} h-[54px]`}
          >
            <span
              className={`transition-opacity ${state.pending ? 'opacity-60 delay-150' : ''}`}
            >
              {usable ? t('show', { count: usable.total }) : t('showProducts')}
            </span>
          </button>
          {/* The page behind the open panel is silent, its number too. */}
          <p role="status" className="sr-only">
            {usable && !state.pending
              ? t('count', { count: usable.total })
              : null}
          </p>
        </div>
      </form>
    </dialog>
  );
}

const rowClass =
  'flex min-h-11 cursor-pointer items-center gap-2.5 py-1 leading-[1.35] has-enabled:hover:text-blue has-disabled:cursor-default has-disabled:text-stone/70 lg:min-h-9';

/** The number of products with the value; nothing when it is not known. */
function ProductCount({ count }: { count: number | null }) {
  if (count === null) return null;
  return (
    <span
      className={`flex-none text-[13px] ${count ? 'text-stone' : 'text-inherit'}`}
    >
      {count}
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
  /** How many of its values are chosen. */
  chosen: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  const t = useTranslations('listing');
  return (
    <details
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
      className="group border-t border-line"
    >
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-2 py-2 text-base font-medium [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 grow break-words">{title}</span>
        {chosen > 0 && (
          <span className="flex-none text-sm font-normal text-blue">
            <span aria-hidden="true">{chosen}</span>
            <span className="sr-only">{t('chosen', { count: chosen })}</span>
          </span>
        )}
        <ChevronIcon className="flex-none text-stone group-open:rotate-180" />
      </summary>
      {/* About eight and a half rows: the cut one shows that there are more. */}
      <div
        role="group"
        aria-label={title}
        className="-mx-1 px-1 pb-3.5 lg:max-h-[320px] lg:overflow-y-auto"
      >
        {children}
      </div>
    </details>
  );
}
