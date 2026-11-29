import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import type { StockGroup } from './network-data.js';

/** A variant the simulation may stock: never made to order, never a kit. */
export interface StockableVariant {
  id: string;
  sku: string;
  group: StockGroup;
  /** Kopecks per piece before the supplier's price jitter. */
  baseCost: bigint;
  perishable: boolean;
  shelfLifeDays: number | null;
  popularity: number;
}

export interface SeedStore {
  id: string;
  name: string;
  /** The warehouse that supplies it. */
  warehouseId: string;
  florists: AuthenticatedUser[];
}

export interface SeedWarehouse {
  id: string;
  name: string;
  storeIds: string[];
}

export interface SeedSupplier {
  id: string;
  name: string;
  groups: StockGroup[];
}

/** What the simulation needs to know about the generated master data. */
export interface MasterData {
  admin: AuthenticatedUser;
  warehouses: SeedWarehouse[];
  stores: SeedStore[];
  couriers: AuthenticatedUser[];
  suppliers: SeedSupplier[];
  variants: StockableVariant[];
}
