import { useEffect, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useInfiniteQuery } from '@tanstack/react-query';
import { currencyFractionDigits, minorToDecimal } from '@flower/i18n';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { useCurrency } from '#/documents/currency';
import { parseCost } from '#/documents/money';
import {
  type BouquetComponent,
  type BouquetDraft,
  MAX_BOUQUET_NAME,
  MAX_BOUQUET_QTY,
  addComponent,
  bouquetUnitPrice,
  changeComponentQty,
  clampBouquetQty,
  isDraftReady,
  removeComponent,
} from '#/pos/bouquet';
import { searchPosProducts } from '#/server/pos.functions';

function productTitle(name: string, label: readonly string[]): string {
  return label.length > 0 ? `${name} (${label.join(', ')})` : name;
}

/**
 * The custom bouquet builder next to the ticket (POS-04): a name, components
 * picked from what the store has (only `kitType=none` products), pieces per
 * component, the live price, the florist's fee and how many bouquets. `initial` reopens a bouquet
 * of the ticket for editing.
 */
export function BouquetBuilder({
  storeId,
  initial,
  defaultName,
  shortVariantIds,
  otherDemand,
  onSave,
  onCancel,
}: {
  storeId: string;
  initial: BouquetDraft | null;
  /** The localized "Custom bouquet", prefilled for a new bouquet. */
  defaultName: string;
  /** Variants a stock conflict named: their components are marked. */
  shortVariantIds: ReadonlySet<string>;
  /** What the rest of the ticket asks per variant (without this bouquet). */
  otherDemand: ReadonlyMap<string, number>;
  onSave: (draft: BouquetDraft) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('pos');
  const common = useTranslations('common');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const searchProducts = useServerFn(searchPosProducts);

  const [name, setName] = useState(initial?.name ?? defaultName);
  const [qty, setQty] = useState(initial?.qty ?? 1);
  const [components, setComponents] = useState<readonly BouquetComponent[]>(
    initial?.components ?? [],
  );
  const [feeText, setFeeText] = useState(
    initial?.fee === undefined
      ? ''
      : minorToDecimal(initial.fee, currencyFractionDigits(currency)),
  );
  const [text, setText] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim().slice(0, 100)), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const products = useInfiniteQuery({
    queryKey: ['pos-products', storeId, 'bouquet', q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      searchProducts({
        data: {
          locationId: storeId,
          q: q === '' ? undefined : q,
          kitType: 'none',
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const found = products.data?.pages.flatMap((page) => page.items) ?? [];

  // An empty or zero fee is no fee.
  const fee =
    feeText.trim() === ''
      ? ({ ok: true, amount: 0n } as const)
      : parseCost(feeText, currency);
  const draft: BouquetDraft = {
    name,
    qty,
    components,
    ...(fee.ok && fee.amount > 0n && { fee: fee.amount }),
  };
  const unitPrice = bouquetUnitPrice(components) + (draft.fee ?? 0n);

  return (
    <section
      aria-labelledby="pos-bouquet"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="pos-bouquet" className="text-lg font-medium">
        {t('bouquet.title')}
      </h2>
      <div className="flex flex-col gap-1">
        <Label htmlFor="pos-bouquet-name">{t('bouquet.nameLabel')}</Label>
        <Input
          id="pos-bouquet-name"
          autoComplete="off"
          maxLength={MAX_BOUQUET_NAME}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="pos-bouquet-search">{t('bouquet.searchLabel')}</Label>
        <Input
          id="pos-bouquet-search"
          type="search"
          autoComplete="off"
          maxLength={100}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {products.isError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t('loadFailed')}</AlertDescription>
        </Alert>
      ) : products.isPending ? null : found.length === 0 ? (
        <p className="text-muted-foreground">{t('noResults')}</p>
      ) : (
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {found.map((product) => (
            <li key={product.variantId}>
              <button
                type="button"
                className="hover:bg-accent flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left disabled:opacity-50"
                disabled={product.availableQty === 0}
                aria-label={t('bouquet.addComponent', {
                  name: productTitle(product.productName, product.label),
                })}
                onClick={() =>
                  setComponents((current) => addComponent(current, product))
                }
              >
                <span className="flex flex-col">
                  <span className="font-medium">
                    {productTitle(product.productName, product.label)}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {product.sku}
                  </span>
                </span>
                <span className="flex flex-col items-end">
                  <span>{money(product.unitPrice)}</span>
                  <span className="text-muted-foreground text-sm">
                    {product.availableQty === 0
                      ? t('outOfStock')
                      : t('available', { qty: product.availableQty })}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {products.hasNextPage && (
        <Button
          variant="outline"
          className="self-start"
          disabled={products.isFetchingNextPage}
          onClick={() => void products.fetchNextPage()}
        >
          {common('showMore')}
        </Button>
      )}

      <h3 className="font-medium">{t('bouquet.components')}</h3>
      {components.length === 0 ? (
        <p className="text-muted-foreground">{t('bouquet.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {components.map((component) => {
            const title = productTitle(component.productName, component.label);
            const short =
              shortVariantIds.has(component.variantId) ||
              component.qty * qty +
                (otherDemand.get(component.variantId) ?? 0) >
                component.availableQty;
            return (
              <li
                key={component.variantId}
                className="flex items-center justify-between gap-2"
              >
                <span className="flex flex-col">
                  <span className="font-medium">{title}</span>
                  <span className="text-muted-foreground text-sm">
                    {component.sku} · {money(component.unitPrice)}
                  </span>
                  {short && (
                    <span className="text-destructive text-sm" role="alert">
                      {t('bouquet.short', {
                        available: component.availableQty,
                      })}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('bouquet.decreaseComponent', { name: title })}
                    disabled={component.qty <= 1}
                    onClick={() =>
                      setComponents((current) =>
                        changeComponentQty(current, component.variantId, -1),
                      )
                    }
                  >
                    −
                  </Button>
                  <span className="w-8 text-center">{component.qty}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('bouquet.increaseComponent', { name: title })}
                    onClick={() =>
                      setComponents((current) =>
                        changeComponentQty(current, component.variantId, 1),
                      )
                    }
                  >
                    +
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('bouquet.removeComponent', { name: title })}
                    onClick={() =>
                      setComponents((current) =>
                        removeComponent(current, component.variantId),
                      )
                    }
                  >
                    ×
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col gap-1">
        <Label htmlFor="pos-bouquet-fee">{t('bouquet.feeLabel')}</Label>
        <Input
          id="pos-bouquet-fee"
          inputMode="decimal"
          autoComplete="off"
          className="max-w-48"
          aria-invalid={!fee.ok}
          value={feeText}
          onChange={(event) => setFeeText(event.target.value)}
        />
        {fee.ok ? (
          <p className="text-muted-foreground text-sm">
            {t('bouquet.feeHint')}
          </p>
        ) : (
          <p className="text-destructive text-sm" role="alert">
            {t('changeInvalid')}
          </p>
        )}
      </div>

      <p className="font-medium" data-testid="pos-bouquet-price">
        {t('bouquet.price', { price: money(unitPrice) })}
      </p>
      <div className="flex items-center gap-2">
        <Label htmlFor="pos-bouquet-qty">{t('bouquet.qtyLabel')}</Label>
        <Input
          id="pos-bouquet-qty"
          type="number"
          min={1}
          max={MAX_BOUQUET_QTY}
          className="w-24"
          value={qty}
          onChange={(event) =>
            setQty(clampBouquetQty(Number(event.target.value) || 1))
          }
        />
      </div>

      <div className="flex gap-2">
        <Button
          disabled={!isDraftReady(draft) || !fee.ok}
          onClick={() => onSave(draft)}
        >
          {initial ? t('bouquet.save') : t('bouquet.add')}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          {t('bouquet.cancel')}
        </Button>
      </div>
    </section>
  );
}
