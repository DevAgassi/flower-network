import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { addToCart } from './cart.functions';
import { useInvalidateCart } from './use-cart';

export type AddStatus = 'idle' | 'busy' | 'added' | 'failed';

/**
 * Adds a variant to the visitor's cart and refreshes the header counter.
 * `pick` finds the variant (a card asks the API first); null means there is
 * nothing to add and the caller took over, e.g. opened the product page.
 */
export function useAddToCart(locale: string) {
  const t = useTranslations('cart');
  const add = useServerFn(addToCart);
  const invalidate = useInvalidateCart();
  const [status, setStatus] = useState<AddStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  async function submit(
    pick: () => string | null | Promise<string | null>,
    qty: number,
  ): Promise<void> {
    setStatus('busy');
    setError(null);
    try {
      const variantId = await pick();
      if (!variantId) {
        setStatus('idle');
        return;
      }
      const result = await add({ data: { locale, variantId, qty } });
      if (result.ok) {
        setStatus('added');
        await invalidate();
      } else {
        setError(t(`errors.${result.error}`));
        setStatus('failed');
      }
    } catch {
      setError(t('errors.generic'));
      setStatus('failed');
    }
  }

  return { status, error, submit };
}
