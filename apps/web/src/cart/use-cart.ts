import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { getCart } from './cart.functions';

const subscribeNothing = () => () => {};

export const CART_QUERY_KEY = ['cart'] as const;

/**
 * The visitor's cart for the header badge. Fetched on the client only, after
 * hydration, so catalog pages never read the cart cookie while rendering on
 * the server and stay cacheable.
 */
export function useCartQuery(locale: string) {
  // False while rendering on the server and during hydration, true after.
  const mounted = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  return useQuery({
    queryKey: CART_QUERY_KEY,
    queryFn: () => getCart({ data: { locale } }),
    enabled: mounted,
    staleTime: 30_000,
  });
}

/** Refetches the badge after a cart write. */
export function useInvalidateCart() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: CART_QUERY_KEY });
}
