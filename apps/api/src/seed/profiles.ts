export type ProfileName = 'tiny' | 'demo' | 'volume';

/** The size of a generated network (docs/modules/platform/seed-data.md). */
export interface SeedProfile {
  name: ProfileName;
  warehouses: number;
  stores: number;
  /** Which catalog size `catalog-data.ts` generates. */
  catalog: ProfileName;
  /** Days of simulated history, ending yesterday. */
  days: number;
  floristsPerStore: number;
  couriers: number;
  suppliers: number;
  /** Storefront customer accounts (some orders of the history belong to them). */
  customers: number;
  /** Longer plans are split into several documents. */
  maxLinesPerDocument: number;
  /** How many stockable variants each store carries, picked by popularity. */
  storeAssortment: { min: number; max: number };
  /** Counter sales per store per day (planned as far as the shelf allows). */
  salesPerStoreDay: { min: number; max: number };
  /** Online orders per store per day, placed through checkout (PLT-21). */
  onlineOrdersPerStoreDay: { min: number; max: number };
}

export const PROFILES: Record<ProfileName, SeedProfile> = {
  tiny: {
    name: 'tiny',
    warehouses: 1,
    stores: 2,
    catalog: 'tiny',
    days: 14,
    floristsPerStore: 1,
    couriers: 1,
    suppliers: 3,
    customers: 3,
    maxLinesPerDocument: 60,
    storeAssortment: { min: 22, max: 34 },
    salesPerStoreDay: { min: 15, max: 25 },
    onlineOrdersPerStoreDay: { min: 3, max: 5 },
  },
  demo: {
    name: 'demo',
    warehouses: 1,
    stores: 5,
    catalog: 'demo',
    days: 90,
    floristsPerStore: 2,
    couriers: 2,
    suppliers: 6,
    customers: 10,
    maxLinesPerDocument: 60,
    storeAssortment: { min: 80, max: 120 },
    salesPerStoreDay: { min: 5, max: 9 },
    onlineOrdersPerStoreDay: { min: 1, max: 3 },
  },
  volume: {
    name: 'volume',
    warehouses: 3,
    stores: 40,
    catalog: 'volume',
    days: 365,
    floristsPerStore: 2,
    couriers: 10,
    suppliers: 20,
    customers: 100,
    maxLinesPerDocument: 80,
    storeAssortment: { min: 250, max: 400 },
    salesPerStoreDay: { min: 3, max: 6 },
    onlineOrdersPerStoreDay: { min: 0, max: 2 },
  },
};

export function isProfileName(value: string): value is ProfileName {
  return value in PROFILES;
}
