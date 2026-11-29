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
import { listProducts } from '#/server/products.functions';

export type KitType = 'none' | 'stocked' | 'made_to_order';

export interface PickedVariant {
  variantId: string;
  sku: string;
  productName: string;
}

interface VariantPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Variants already on the document: they are not offered (pass `[]` to offer all). */
  excludeVariantIds: readonly string[];
  /** Offer only variants of this kit type (the API filters products, the picker the variants). */
  kitType?: KitType;
  onPick: (variant: PickedVariant) => void;
}

/**
 * Dialog to add a product to a document's lines: search products by name
 * (Enter or the button; an empty search lists the newest), rows are the
 * **sellable** variants as "product · SKU". Picking a row adds it and closes
 * the dialog (one product per opening). Reused by every stock document.
 */
export function VariantPicker({
  open,
  onOpenChange,
  excludeVariantIds,
  kitType,
  onPick,
}: VariantPickerProps) {
  const t = useTranslations('documents.variantPicker');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the search and its results start empty each time. */}
        <PickerBody
          excludeVariantIds={excludeVariantIds}
          kitType={kitType}
          onPick={(variant) => {
            onPick(variant);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({
  excludeVariantIds,
  kitType,
  onPick,
}: Pick<VariantPickerProps, 'excludeVariantIds' | 'kitType' | 'onPick'>) {
  const t = useTranslations('documents.variantPicker');
  const common = useTranslations('common');
  const list = useServerFn(listProducts);
  const [q, setQ] = useState<string | undefined>(undefined);

  const products = useInfiniteQuery({
    queryKey: ['variant-picker', q, kitType ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { q, kitType, cursor: pageParam, limit: 20 } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

  const variants: PickedVariant[] = (products.data?.pages ?? [])
    .flatMap((page) => page.items)
    .flatMap((product) =>
      product.variants
        .filter(
          (variant) =>
            product.sellableVariantIds.includes(variant.id) &&
            (kitType === undefined || variant.kitType === kitType) &&
            !excludeVariantIds.includes(variant.id),
        )
        .map((variant) => ({
          variantId: variant.id,
          sku: variant.sku,
          productName: product.name,
        })),
    );

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The dialog renders in a portal, but React events bubble through the
    // component tree: without this the document form around the picker
    // receives the submit and saves the draft.
    event.stopPropagation();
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
      {products.isPending ? null : products.isError ? (
        <div className="flex items-center gap-2">
          <p className="text-destructive text-sm">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void products.refetch()}>
            {common('retry')}
          </Button>
        </div>
      ) : variants.length === 0 && !products.hasNextPage ? (
        <p className="text-muted-foreground text-sm">{t('empty')}</p>
      ) : (
        <ul className="flex max-h-80 flex-col overflow-y-auto">
          {variants.map((variant) => (
            <li key={variant.variantId}>
              <button
                type="button"
                className="hover:bg-accent w-full rounded-md px-3 py-2 text-left text-sm"
                onClick={() => onPick(variant)}
              >
                {variant.productName} · {variant.sku}
              </button>
            </li>
          ))}
        </ul>
      )}
      {products.hasNextPage && (
        <div>
          <Button
            variant="outline"
            disabled={products.isFetchingNextPage}
            onClick={() => void products.fetchNextPage()}
          >
            {common('showMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
