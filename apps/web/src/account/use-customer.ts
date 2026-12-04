import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { getCustomer } from './account.functions';

const subscribeNothing = () => () => {};

export const CUSTOMER_QUERY_KEY = ['customer'] as const;

/**
 * The signed-in customer for the header link. Fetched on the client only,
 * after hydration, so catalog pages never read the customer cookie while
 * rendering on the server and stay cacheable.
 */
export function useCustomerQuery() {
  // False while rendering on the server and during hydration, true after.
  const mounted = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  return useQuery({
    queryKey: CUSTOMER_QUERY_KEY,
    queryFn: () => getCustomer(),
    enabled: mounted,
    staleTime: 30_000,
  });
}

/** Refetches the header link after a sign-in or sign-out. */
export function useInvalidateCustomer() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: CUSTOMER_QUERY_KEY });
}
