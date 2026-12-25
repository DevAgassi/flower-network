import { type ReactNode, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';

const FIRST = 10;
const MORE = 30;

interface FirstRowsProps<T> {
  rows: T[];
  children: (visible: T[]) => ReactNode;
}

/**
 * The first ten rows of a loaded list and a button for the next ones. Give it
 * a `key` of what the list depends on, so another list starts from ten again.
 */
export function FirstRows<T>({ rows, children }: FirstRowsProps<T>) {
  const t = useTranslations('common');
  const [limit, setLimit] = useState(FIRST);

  return (
    <>
      {children(rows.slice(0, limit))}
      {rows.length > limit && (
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLimit(limit + MORE)}
          >
            {t('showMore')}
          </Button>
          <p className="text-muted-foreground text-sm">
            {t('shownOf', { shown: limit, total: rows.length })}
          </p>
        </div>
      )}
    </>
  );
}
