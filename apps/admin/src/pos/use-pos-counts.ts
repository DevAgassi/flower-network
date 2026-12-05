import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { listPosPickups } from '#/server/pos-pickups.functions';
import { listPosQueue } from '#/server/pos-orders.functions';
import { COUNT_LIMIT, countLabel } from './queue';
import { PICKUPS_COUNT_KEY, QUEUE_COUNT_KEY } from './use-pos-feed';

/**
 * Counts for the tab labels: new orders (`confirmed`) and ready pickups, each
 * read as one page of up to 200 (a full page reads "200+"). `null` until known.
 * The feed refreshes both.
 */
export function usePosCounts(storeId: string): {
  orders: string | null;
  pickups: string | null;
} {
  const loadQueue = useServerFn(listPosQueue);
  const loadPickups = useServerFn(listPosPickups);
  const orders = useQuery({
    queryKey: [QUEUE_COUNT_KEY, storeId],
    queryFn: async () => {
      const page = await loadQueue({
        data: { locationId: storeId, state: 'confirmed', limit: COUNT_LIMIT },
      });
      return countLabel(page.items.length, page.nextCursor !== null);
    },
    staleTime: 0,
  });
  const pickups = useQuery({
    queryKey: [PICKUPS_COUNT_KEY, storeId],
    queryFn: async () => {
      const page = await loadPickups({
        data: { locationId: storeId, limit: COUNT_LIMIT },
      });
      return countLabel(page.items.length, page.nextCursor !== null);
    },
    staleTime: 0,
  });
  return { orders: orders.data ?? null, pickups: pickups.data ?? null };
}
