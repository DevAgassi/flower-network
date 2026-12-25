import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { ProductThumb } from '#/components/product-thumb';
import type { CartCardLine } from './cart.functions';
import { MAX_LINE_QTY } from './cart-logic';
import type { StoreFit } from './store-fit';

/** One line of the cart: photo, name, quantity, sum. */
export function CartLine({
  item,
  locale,
  busy,
  elsewhere,
  onStore,
  onQty,
  onRemove,
}: {
  item: CartCardLine;
  locale: string;
  /** A change is being saved: the buttons do nothing. */
  busy: boolean;
  /** Other stores with enough of it, the best first; null when unknown. */
  elsewhere: StoreFit[] | null;
  onStore: (storeId: string) => void;
  onQty: (qty: number) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('cart');
  const { card } = item;
  const name = card?.productName ?? item.productName;
  const gone = item.issues.includes('not_available');
  const left = item.issues.includes('insufficient_stock')
    ? (item.availableQty ?? 0)
    : 0;
  const details = [...(card?.options ?? []), t('sku', { sku: item.sku })];
  const photo = (
    <ProductThumb
      image={card?.image}
      className="h-[110px] w-[88px] md:h-[120px] md:w-24"
    />
  );
  const link = card?.productSlug && {
    to: '/$locale/p/$slug' as const,
    params: { locale, slug: card.productSlug },
    search: { variant: item.variantId },
  };

  return (
    <li className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3.5 gap-y-3 border-line py-4 not-first:border-t md:grid-cols-[96px_minmax(0,1fr)_128px_128px] md:grid-rows-[auto_1fr] md:gap-x-5 md:gap-y-1 md:py-5">
      <div className="md:row-span-2">
        {link ? (
          // The name next to it is the same link.
          <Link {...link} tabIndex={-1} aria-hidden="true">
            {photo}
          </Link>
        ) : (
          photo
        )}
      </div>
      <div className="min-w-0 md:row-span-2">
        <h2 className="text-[17px] leading-[1.35] font-medium break-words">
          {link ? <Link {...link}>{name}</Link> : name}
        </h2>
        <p className="mt-1 text-sm break-words text-stone">
          {details.join(' · ')}
        </p>
        {item.unitPriceText && (
          <p className="mt-0.5 text-sm text-stone">
            {t('unitPrice', { price: item.unitPriceText })}
          </p>
        )}
        {item.issues.map((issue) => (
          <p key={issue} className="mt-2 text-sm text-berry">
            {t(`lineIssues.${issue}`, { available: item.availableQty ?? 0 })}
          </p>
        ))}
        {left > 0 && (
          <button
            type="button"
            aria-disabled={busy}
            onClick={() => onQty(left)}
            className="text-action min-h-11 font-medium"
          >
            {t('keep', { count: left })}
          </button>
        )}
        {item.issues.includes('insufficient_stock') && elsewhere && (
          <Elsewhere stores={elsewhere} busy={busy} onStore={onStore} />
        )}
      </div>
      <div className="col-span-2 flex items-center justify-between gap-3 md:contents">
        {!gone && (
          <div
            role="group"
            aria-label={t('quantityOf', { name })}
            className="grid h-11 flex-none grid-cols-[42px_40px_42px] items-stretch rounded-control border border-line bg-white shadow-sm md:col-start-3 md:row-span-2 md:self-start"
          >
            <button
              type="button"
              disabled={item.qty <= 1}
              aria-disabled={busy}
              aria-label={t('decrease')}
              onClick={() => onQty(item.qty - 1)}
              className="text-xl disabled:opacity-40"
            >
              −
            </button>
            <output className="self-center text-center font-medium">
              {item.qty}
            </output>
            <button
              type="button"
              disabled={item.qty >= MAX_LINE_QTY}
              aria-disabled={busy}
              aria-label={t('increase')}
              onClick={() => onQty(item.qty + 1)}
              className="text-xl disabled:opacity-40"
            >
              +
            </button>
          </div>
        )}
        {/* On a computer under the sum. */}
        <button
          type="button"
          aria-disabled={busy}
          aria-label={t('removeOf', { name })}
          onClick={onRemove}
          className="text-action min-h-11 text-stone md:col-start-4 md:row-start-2 md:self-start md:justify-self-end"
        >
          {t('remove')}
        </button>
        {item.totalText && (
          <strong className="text-lg font-semibold whitespace-nowrap md:col-start-4 md:row-start-1 md:justify-self-end md:pt-2">
            {item.totalText}
          </strong>
        )}
      </div>
    </li>
  );
}

/** Where the line can be had, and what else a change of the store costs. */
function Elsewhere({
  stores,
  busy,
  onStore,
}: {
  stores: StoreFit[];
  busy: boolean;
  onStore: (storeId: string) => void;
}) {
  const t = useTranslations('cart.elsewhere');
  const [best] = stores;
  if (!best) return <p className="mt-1 text-sm">{t('nowhere')}</p>;
  return (
    <>
      <p className="mt-1 text-sm">
        {t('stores', { names: stores.map((s) => s.name).join(', ') })}
        {best.missing.length > 0 && (
          <> {t('loses', { name: best.name, count: best.missing.length })}</>
        )}
      </p>
      <button
        type="button"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) onStore(best.id);
        }}
        className="text-action min-h-11 font-medium"
      >
        {t('switch', { name: best.name })}
      </button>
    </>
  );
}
