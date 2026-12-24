import { Link, useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import type {
  OptionType,
  ProductPage,
  StoreOption,
} from '#/catalog/catalog.functions';
import {
  type ListingSearch,
  activeStoreId,
  normalizeOptions,
} from '#/catalog/catalog-paths';
import { buttonClass } from './button-class';
import { ProductGrid } from './product-card';

interface ProductListingProps {
  page: ProductPage;
  optionTypes: OptionType[];
  stores: StoreOption[];
  search: ListingSearch;
}

/**
 * Filters, products and paging of a listing page. Every control only changes
 * the URL search params; the route loader reads them (docs/modules/platform/api-contract.md).
 */
export function ProductListing({
  page,
  optionTypes,
  stores,
  search,
}: ProductListingProps) {
  const t = useTranslations('listing');
  const navigate = useNavigate();
  const selected = new Set(search.options?.split(',') ?? []);
  const filtered = Boolean(search.q || search.options);
  const store = activeStoreId(search.store, stores);
  // On a phone the filters are closed at first: open, they fill the screen.
  const [open, setOpen] = useState(false);
  const formId = useId();

  return (
    <div className="grid gap-5 md:grid-cols-[14rem_1fr] md:gap-8">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={formId}
        onClick={() => setOpen(!open)}
        className={`${buttonClass.plain} h-11 justify-self-start md:hidden`}
      >
        {t('filters')}
      </button>
      <form
        id={formId}
        aria-label={t('filters')}
        // Remount when the URL changes, so the checkboxes follow back/forward.
        key={`${search.q ?? ''}|${search.options ?? ''}|${store ?? ''}`}
        onSubmit={(event) => {
          event.preventDefault();
          setOpen(false);
          const form = new FormData(event.currentTarget);
          const q = String(form.get('q') ?? '').trim();
          const options = normalizeOptions(form.getAll('option').map(String));
          const chosen = activeStoreId(String(form.get('store') ?? ''), stores);
          void navigate({
            to: '.',
            search: {
              ...(q.length >= 2 ? { q } : {}),
              ...(options.length ? { options: options.join(',') } : {}),
              ...(chosen ? { store: chosen } : {}),
            },
          });
        }}
        className={`space-y-4 text-sm md:block ${open ? '' : 'hidden'}`}
      >
        <h2 className="hidden font-semibold md:block">{t('filters')}</h2>
        <input
          name="q"
          type="search"
          defaultValue={search.q}
          minLength={2}
          maxLength={100}
          aria-label={t('search')}
          placeholder={t('search')}
          className="h-11 w-full rounded border px-3"
        />
        <label className="block">
          <span className="font-medium">{t('store')}</span>
          <select
            name="store"
            defaultValue={store ?? ''}
            className="mt-1 h-11 w-full rounded border px-3"
          >
            <option value="">{t('allStores')}</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {optionTypes
          .filter((type) => type.values.length)
          .map((type) => (
            <fieldset key={type.id}>
              <legend className="font-medium">{type.name}</legend>
              {type.values.map((value) => (
                <label key={value.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="option"
                    value={value.id}
                    defaultChecked={selected.has(value.id)}
                  />
                  {value.name}
                </label>
              ))}
            </fieldset>
          ))}
        <div className="flex gap-2">
          <button type="submit" className={`${buttonClass.plain} h-11`}>
            {t('apply')}
          </button>
          {filtered && (
            <Link
              to="."
              search={{ store }}
              className="flex h-11 items-center px-3 underline"
            >
              {t('reset')}
            </Link>
          )}
        </div>
      </form>
      <section>
        <ProductGrid products={page.items} />
        <nav className="mt-8 flex gap-4" aria-label={t('paging')}>
          {search.cursor && (
            <Link
              to="."
              search={{ ...search, cursor: undefined }}
              className="underline"
            >
              {t('first')}
            </Link>
          )}
          {page.nextCursor && (
            <Link
              to="."
              search={{ ...search, cursor: page.nextCursor }}
              className="underline"
            >
              {t('next')}
            </Link>
          )}
        </nav>
      </section>
    </div>
  );
}
