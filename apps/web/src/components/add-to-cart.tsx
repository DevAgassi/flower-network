import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { MAX_LINE_QTY } from '#/cart/cart-logic';
import { useAddToCart } from '#/cart/use-add-to-cart';
import { buttonClass } from './button-class';

/** Quantity (1–99) and the "Add to cart" button of the chosen variant. */
export function AddToCart({
  locale,
  variantId,
}: {
  locale: string;
  variantId: string | undefined;
}) {
  const t = useTranslations('product');
  const { status, error, submit } = useAddToCart(locale);
  const [qty, setQty] = useState(1);

  const clamp = (value: number) =>
    Math.min(MAX_LINE_QTY, Math.max(1, Math.trunc(value) || 1));

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <div
          className="flex h-[54px] items-stretch overflow-hidden rounded-control border border-line bg-white shadow-sm"
          role="group"
          aria-label={t('quantity')}
        >
          <button
            type="button"
            aria-label={t('decrease')}
            disabled={qty <= 1}
            onClick={() => setQty(clamp(qty - 1))}
            className="w-11 disabled:opacity-40"
          >
            −
          </button>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_LINE_QTY}
            value={qty}
            aria-label={t('quantity')}
            onChange={(event) => setQty(clamp(Number(event.target.value)))}
            className="w-14 text-center"
          />
          <button
            type="button"
            aria-label={t('increase')}
            disabled={qty >= MAX_LINE_QTY}
            onClick={() => setQty(clamp(qty + 1))}
            className="w-11 disabled:opacity-40"
          >
            +
          </button>
        </div>
        <button
          type="button"
          disabled={!variantId || status === 'busy'}
          onClick={() => void submit(() => variantId ?? null, qty)}
          className={`${buttonClass.buy} h-[54px] min-w-[200px] grow md:max-w-[320px]`}
        >
          {t('addToCart')}
        </button>
      </div>
      <div role="status" aria-live="polite" className="mt-2 text-sm">
        {status === 'added' && (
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
        )}
        {status === 'failed' && <p className="text-berry">{error}</p>}
      </div>
    </div>
  );
}
