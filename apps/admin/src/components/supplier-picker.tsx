import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Input } from '#/components/ui/input';
import { listSuppliers } from '#/server/suppliers.functions';

export interface SupplierRef {
  id: string;
  name: string;
}

interface SupplierPickerProps {
  id?: string;
  value: SupplierRef | null;
  onChange: (supplier: SupplierRef) => void;
  invalid?: boolean;
}

/** A button showing the chosen supplier; it opens a dialog that searches active suppliers by name or tax id. */
export function SupplierPicker({
  id,
  value,
  onChange,
  invalid,
}: SupplierPickerProps) {
  const t = useTranslations('goodsReceipts.supplierPicker');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        id={id}
        type="button"
        variant="outline"
        className="w-full justify-start font-normal"
        aria-invalid={invalid}
        onClick={() => setOpen(true)}
      >
        {value ? value.name : t('choose')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          {/* Mounted only while open, so the search starts empty each time. */}
          <PickerBody
            onPick={(supplier) => {
              onChange(supplier);
              setOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function PickerBody({ onPick }: { onPick: (supplier: SupplierRef) => void }) {
  const t = useTranslations('goodsReceipts.supplierPicker');
  const common = useTranslations('common');
  const list = useServerFn(listSuppliers);
  const [q, setQ] = useState<string | undefined>(undefined);

  const suppliers = useInfiniteQuery({
    queryKey: ['supplier-picker', q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { q, includeArchived: false, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = suppliers.data?.pages.flatMap((page) => page.items) ?? [];

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('q');
    setQ((typeof value === 'string' && value.trim()) || undefined);
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={onSearch} className="flex gap-2">
        <Input
          type="search"
          name="q"
          maxLength={100}
          autoFocus
          placeholder={t('search')}
          aria-label={t('search')}
        />
        <Button type="submit" variant="outline">
          {t('searchButton')}
        </Button>
      </form>
      {suppliers.isPending ? null : suppliers.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive text-sm">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void suppliers.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('empty')}</p>
      ) : (
        <ul className="flex max-h-80 flex-col overflow-y-auto">
          {items.map((supplier) => (
            <li key={supplier.id}>
              <button
                type="button"
                className="hover:bg-accent w-full rounded-md px-3 py-2 text-left text-sm"
                onClick={() => onPick({ id: supplier.id, name: supplier.name })}
              >
                {supplier.name}
                {supplier.taxId ? ` · ${supplier.taxId}` : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
      {suppliers.hasNextPage && (
        <div>
          <Button
            variant="outline"
            disabled={suppliers.isFetchingNextPage}
            onClick={() => void suppliers.fetchNextPage()}
          >
            {common('showMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
