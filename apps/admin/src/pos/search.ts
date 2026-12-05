import { z } from 'zod';

export const POS_TABS = ['sale', 'pickups', 'orders'] as const;
export type PosTab = (typeof POS_TABS)[number];

/**
 * Search of `/pos`: the store being sold at and the tab of its desk; an unknown
 * or malformed value is dropped (the tab then defaults to the sale).
 */
export const posSearchSchema = z.object({
  store: z.uuid().optional().catch(undefined),
  tab: z.enum(POS_TABS).optional().catch(undefined),
});

/**
 * The store of the screen: the one in the URL when the user may sell there, else
 * the only store of the user, else none (the cashier picks).
 */
export function resolveStore<T extends { id: string }>(
  stores: readonly T[],
  store: string | undefined,
): T | undefined {
  return (
    stores.find((candidate) => candidate.id === store) ??
    (stores.length === 1 ? stores[0] : undefined)
  );
}
