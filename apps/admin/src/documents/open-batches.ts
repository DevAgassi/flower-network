import { useServerFn } from '@tanstack/react-start';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { type StockBatch, listBatches } from '#/server/stock.functions';

export interface OpenBatches {
  /** Oldest first, as the API lists them. */
  batches: StockBatch[];
  /** The API has more batches than the first page. */
  more: boolean;
}

const KEY = 'open-batches';

/** Open batches of a variant at a location: the first page (50) is enough to pick from. `data` is null when the load failed. */
export function useOpenBatches(
  locationId: string,
  variantId: string,
  enabled = true,
) {
  const fetchBatches = useServerFn(listBatches);
  return useQuery({
    queryKey: [KEY, locationId, variantId],
    enabled: enabled && locationId !== '',
    queryFn: async (): Promise<OpenBatches | null> => {
      const answer = await fetchBatches({ data: { locationId, variantId } });
      if (!answer.ok) return null;
      return {
        batches: answer.page.items,
        more: answer.page.nextCursor !== null,
      };
    },
  });
}

/** Receipt dates (batch id → ISO) of every batch loaded for the location so far, to name a short batch in an error. */
export function cachedBatchDates(
  queryClient: QueryClient,
  locationId: string,
): Record<string, string> {
  const dates: Record<string, string> = {};
  for (const [, data] of queryClient.getQueriesData<OpenBatches | null>({
    queryKey: [KEY, locationId],
  })) {
    for (const batch of data?.batches ?? []) dates[batch.id] = batch.receivedAt;
  }
  return dates;
}
