import { Link } from '@tanstack/react-router';
import type { ReactNode, Ref } from 'react';
import { useTranslations } from 'use-intl';
import { MAX_LINE_QTY } from '#/cart/cart-logic';
import type { Product } from '#/catalog/catalog.functions';
import { type Variant, pickVariant } from '#/catalog/catalog-paths';
import { buttonClass } from '#/components/button-class';
import type { StoreShortage } from './product-content';
import type { Buy } from './use-buy';

/** Id of the table with the shops, where the card's link leads. */
export const PICKUP_ID = 'pickup';

/** Shops that have the variant; null while it is not known. */
export type InShops = number | 'failed' | null;

/** The name, the price, the options and the purchase of the chosen variant. */
export function BuyCard({
  product,
  variant,
  onChoose,
  inShops,
  shortage,
  buy,
  locale,
  buttonRef,
}: {
  product: Product;
  variant: Variant;
  onChoose: (variantId: string) => void;
  inShops: InShops;
  /** The visitor's store has fewer than wanted; other stores may have it. */
  shortage: StoreShortage | null;
  buy: Buy;
  locale: string;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  const t = useTranslations('product');
  const soldOut = inShops === 0;

  return (
    <div className="rounded-panel bg-white px-[18px] py-5 shadow-md lg:px-[26px] lg:pt-[26px] lg:pb-6">
      <h1 className="font-serif text-[28px] leading-[1.18] tracking-[-0.015em] break-words md:text-[32px]">
        {product.name}
      </h1>
      {variant.kitType === 'made_to_order' && (
        <p className="mt-1.5 text-[15px] text-stone">{t('madeToOrder')}</p>
      )}
      <p
        className={`mt-3.5 text-[30px] leading-[1.2] font-semibold ${soldOut ? 'text-stone' : ''}`}
      >
        {variant.priceText}
      </p>
      {product.optionTypes.map((type) => (
        <fieldset key={type.id} className="mt-5">
          <legend className="mb-2 text-sm text-stone">{type.name}</legend>
          <div className="flex flex-wrap gap-2">
            {type.values.map((value) => (
              <button
                key={value.id}
                type="button"
                aria-pressed={variant.optionValueIds.includes(value.id)}
                onClick={() => {
                  const next = pickVariant(product.variants, variant, value.id);
                  if (next) onChoose(next.id);
                }}
                className="min-h-12 max-w-full min-w-[calc((100%-16px)/3)] rounded-control border border-line bg-white px-2 py-1.5 leading-[1.3] break-words aria-pressed:border-blue aria-pressed:bg-sky aria-pressed:font-medium aria-pressed:inset-ring aria-pressed:inset-ring-blue"
              >
                {value.name}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <StockBox inShops={inShops} />
      <div role="status" className="text-[15px] not-empty:mt-3">
        {shortage && !soldOut && <Shortage {...shortage} />}
      </div>
      <div className="mt-4 flex gap-2.5">
        <QtyStepper qty={buy.qty} setQty={buy.setQty} />
        <button
          ref={buttonRef}
          type="button"
          disabled={soldOut || buy.busy}
          onClick={buy.add}
          className={`${buttonClass.buy} h-[54px] min-w-0 grow px-2!`}
        >
          {t('addToCart')}
        </button>
      </div>
      <div role="status" className="text-[15px] not-empty:mt-3">
        <BuyResult buy={buy} locale={locale} />
      </div>
      <p className="mt-4 text-[13px] text-stone">
        {t('sku', { sku: variant.sku })}
      </p>
    </div>
  );
}

/** "Added" with the way to the cart, or why it did not work. */
export function BuyResult({ buy, locale }: { buy: Buy; locale: string }) {
  const t = useTranslations('product');
  if (buy.status === 'failed') {
    return <p className="text-berry">{buy.error}</p>;
  }
  if (buy.status !== 'added') return null;
  return (
    <p>
      {t('added')}{' '}
      <Link
        to="/$locale/cart"
        params={{ locale }}
        className="font-medium text-blue underline"
      >
        {t('goToCart')}
      </Link>
    </p>
  );
}

function Shortage({ name, left, others }: StoreShortage) {
  const t = useTranslations('product.shortage');
  return (
    <p>
      <span className="text-berry">{t('own', { name, count: left })}</span>{' '}
      {others.length > 0 && t('others', { names: others.join(', ') })}
    </p>
  );
}

function StockBox({ inShops }: { inShops: InShops }) {
  const t = useTranslations('product.stock');
  const box = (look: string, children: ReactNode) => (
    <p
      className={`mt-5 flex min-h-12 flex-wrap items-center justify-between gap-x-4 rounded-control px-4 py-2.5 text-[15px] ${look}`}
    >
      {children}
    </p>
  );
  if (inShops === null) return box('bg-mist text-stone', t('loading'));
  if (inShops === 'failed') return box('bg-mist text-stone', t('failed'));
  if (inShops === 0) return box('bg-mist font-medium', t('none'));
  return box(
    'bg-sky',
    <>
      <span className="font-medium">{t('inShops', { count: inShops })}</span>
      <a href={`#${PICKUP_ID}`} className="text-blue">
        {t('where')}
      </a>
    </>,
  );
}

function QtyStepper({ qty, setQty }: Pick<Buy, 'qty' | 'setQty'>) {
  const t = useTranslations('product');
  return (
    <div
      role="group"
      aria-label={t('quantity')}
      className="flex h-[54px] flex-none items-stretch overflow-hidden rounded-control border border-line bg-white shadow-sm"
    >
      <button
        type="button"
        aria-label={t('decrease')}
        disabled={qty <= 1}
        onClick={() => setQty(qty - 1)}
        className="w-10 -outline-offset-2 disabled:opacity-40"
      >
        −
      </button>
      <input
        type="text"
        inputMode="numeric"
        value={qty}
        maxLength={String(MAX_LINE_QTY).length}
        aria-label={t('quantity')}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setQty(Number(event.target.value))}
        className="w-9 text-center -outline-offset-2"
      />
      <button
        type="button"
        aria-label={t('increase')}
        disabled={qty >= MAX_LINE_QTY}
        onClick={() => setQty(qty + 1)}
        className="w-10 -outline-offset-2 disabled:opacity-40"
      >
        +
      </button>
    </div>
  );
}
