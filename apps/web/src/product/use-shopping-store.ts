import { useSyncExternalStore } from 'react';
import { useCartQuery } from '#/cart/use-cart';
import { chosenStore, subscribeChosenStore } from '#/catalog/chosen-store';

/**
 * The store that would prepare the visitor's order: the one of the cart, or
 * the remembered one while the cart has none. Null until the cart is read, so
 * the page does not first speak about another store.
 */
export function useShoppingStore(locale: string): string | null {
  const cart = useCartQuery(locale);
  const remembered = useSyncExternalStore(
    subscribeChosenStore,
    chosenStore,
    () => undefined,
  );
  if (cart.isPending) return null;
  return cart.data?.locationId ?? remembered ?? null;
}
