import { useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  applyCoupon,
  removeCartItem,
  removeCoupon,
  setCartItem,
  setCartLocation,
} from './cart.functions';
import type { CartWriteResult } from './cart-logic';
import { useInvalidateCart } from './use-cart';

/**
 * The changes of the cart page, one at a time: a quantity is counted from the
 * one on the page, so the next click waits for the answer to this one.
 */
export function useCartChanges(locale: string) {
  const t = useTranslations('cart');
  const router = useRouter();
  const invalidateBadge = useInvalidateCart();
  const setItem = useServerFn(setCartItem);
  const removeItem = useServerFn(removeCartItem);
  const setLocation = useServerFn(setCartLocation);
  const applyCode = useServerFn(applyCoupon);
  const dropCode = useServerFn(removeCoupon);
  const running = useRef(false);
  /** The arrow keys go through the stores faster than they are saved. */
  const wanted = useRef<string>(null);
  const [store, setStore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Runs a change, then the store chosen meanwhile, and shows the new cart. */
  async function run(change?: () => Promise<CartWriteResult | null>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    /** The text of a refusal, null when the change is saved. */
    const refusalOf = async (write: () => Promise<CartWriteResult | null>) => {
      const result = await write();
      return result && !result.ok ? t(`errors.${result.error}`) : null;
    };
    try {
      const refusal = change ? await refusalOf(change) : null;
      setError(refusal);
      do {
        while (wanted.current) {
          const locationId = wanted.current;
          wanted.current = null;
          const storeRefusal = await refusalOf(() =>
            setLocation({ data: { locale, locationId } }),
          );
          setError(refusal ?? storeRefusal);
        }
        await Promise.all([router.invalidate(), invalidateBadge()]);
        // A store chosen while the page was being read again.
      } while (wanted.current);
    } catch {
      setError(t('errors.generic'));
    } finally {
      wanted.current = null;
      running.current = false;
      setStore(null);
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    /** The store being saved; null when the cart has the last one. */
    store,
    setQty: (variantId: string, qty: number) =>
      run(() => setItem({ data: { locale, variantId, qty } })),
    remove: (variantId: string) =>
      run(async () => {
        await removeItem({ data: { locale, variantId } });
        return null;
      }),
    chooseStore: (locationId: string) => {
      wanted.current = locationId;
      setStore(locationId);
      return run();
    },
    /** Resolves to the text of a refusal, null when the code is taken. */
    applyPromo: async (code: string): Promise<string | null> => {
      let refusal: string | null = null;
      await run(async () => {
        const result = await applyCode({ data: { locale, code } });
        if (!result.ok) refusal = t(`promo.reasons.${result.reason}`);
        return null;
      });
      return refusal;
    },
    removePromo: () =>
      run(async () => {
        await dropCode({ data: { locale } });
        return null;
      }),
  };
}
