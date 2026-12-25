import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { MAX_RULE_IDS } from '#/promotions/payload';
import { listProducts } from '#/server/products.functions';
import type { ProductName } from '#/server/promotions.functions';

interface ProductPickerProps {
  /** Ids of the rule, in the order they were added. */
  ids: string[];
  /** Names known so far (saved products loaded by id, products found by search). */
  names: Record<string, string>;
  /** Most products that can be chosen. */
  max?: number;
  onNamesFound: (found: ProductName[]) => void;
  onChange: (ids: string[]) => void;
}

/**
 * Products of a rule or an article: a search box over the catalog, the chosen products by
 * name. A product that no longer exists has no name and shows as unknown; it
 * can be removed.
 */
export function ProductPicker({
  ids,
  names,
  max = MAX_RULE_IDS,
  onNamesFound,
  onChange,
}: ProductPickerProps) {
  const t = useTranslations('promotions.form.products');
  const common = useTranslations('common');
  const search = useServerFn(listProducts);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductName[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  async function runSearch() {
    const q = query.trim();
    if (q === '') return;
    setPending(true);
    setFailed(false);
    try {
      const page = await search({ data: { q, limit: 10 } });
      const found = page.items.map(({ id, name }) => ({ id, name }));
      onNamesFound(found);
      setResults(found);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const full = ids.length >= max;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Input
          type="search"
          value={query}
          maxLength={100}
          placeholder={t('search')}
          aria-label={t('search')}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter must not submit the form around.
            if (event.key === 'Enter') {
              event.preventDefault();
              void runSearch();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={pending || query.trim() === ''}
          onClick={() => void runSearch()}
        >
          {t('searchButton')}
        </Button>
      </div>
      {failed && (
        <p className="text-destructive text-sm">{t('searchFailed')}</p>
      )}
      {results &&
        (results.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('noResults')}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {results.map((product) => (
              <li
                key={product.id}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <span>{product.name}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={ids.includes(product.id) || full}
                  onClick={() => onChange([...ids, product.id])}
                >
                  {ids.includes(product.id) ? t('added') : t('add')}
                </Button>
              </li>
            ))}
          </ul>
        ))}
      {ids.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('none')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {ids.map((id) => (
            <li
              key={id}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <span className={names[id] ? '' : 'text-muted-foreground italic'}>
                {names[id] ?? t('unknown')}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(ids.filter((other) => other !== id))}
              >
                {common('delete')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {full && (
        <p className="text-muted-foreground text-sm">{t('limit', { max })}</p>
      )}
    </div>
  );
}
