import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { addToCart } from '#/cart/cart.functions';
import { MAX_LINE_QTY } from '#/cart/cart-logic';
import { useInvalidateCart } from '#/cart/use-cart';

type Status = 'idle' | 'busy' | 'added' | 'failed';

/** Quantity (1–99) and the "Add to cart" button of the chosen variant. */
export function AddToCart({
  locale,
  variantId,
}: {
  locale: string;
  variantId: string | undefined;
}) {
  const t = useTranslations('product');
  const tc = useTranslations('cart');
  const add = useServerFn(addToCart);
  const invalidate = useInvalidateCart();
  const [qty, setQty] = useState(1);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);

  const clamp = (value: number) =>
    Math.min(MAX_LINE_QTY, Math.max(1, Math.trunc(value) || 1));

  async function submit() {
    if (!variantId) return;
    setStatus('busy');
    try {
      const result = await add({ data: { locale, variantId, qty } });
      if (result.ok) {
        setStatus('added');
        await invalidate();
      } else {
        setError(tc(`errors.${result.error}`));
        setStatus('failed');
      }
    } catch {
      setError(tc('errors.generic'));
      setStatus('failed');
    }
  }

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <div
          className="flex items-center"
          role="group"
          aria-label={t('quantity')}
        >
          <button
            type="button"
            aria-label={t('decrease')}
            disabled={qty <= 1}
            onClick={() => setQty(clamp(qty - 1))}
            className="rounded-l border px-3 py-1 disabled:opacity-40"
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
            className="w-16 border-y px-2 py-1 text-center"
          />
          <button
            type="button"
            aria-label={t('increase')}
            disabled={qty >= MAX_LINE_QTY}
            onClick={() => setQty(clamp(qty + 1))}
            className="rounded-r border px-3 py-1 disabled:opacity-40"
          >
            +
          </button>
        </div>
        <button
          type="button"
          disabled={!variantId || status === 'busy'}
          onClick={() => void submit()}
          className="rounded bg-neutral-900 px-4 py-2 text-white disabled:opacity-40"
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
              className="font-medium underline"
            >
              {t('goToCart')}
            </Link>
          </p>
        )}
        {status === 'failed' && <p className="text-red-700">{error}</p>}
      </div>
    </div>
  );
}
