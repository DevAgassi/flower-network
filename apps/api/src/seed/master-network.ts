import {
  toAuthenticatedUser,
  type AuthenticatedUser,
} from '../identity/authenticated-user.js';
import { createStaffRequestSchema } from '../identity/identity.contract.js';
import {
  createLocationRequestSchema,
  updateLocationRequestSchema,
} from '../locations/locations.contract.js';
import { createSupplierRequestSchema } from '../procurement/procurement.contract.js';
import {
  buildLocations,
  buildSuppliers,
  DELIVERY_SCHEDULE,
  DELIVERY_ZONES,
  staffName,
} from './network-data.js';
import type { SeedProfile } from './profiles.js';
import { SEED_STAFF_DOMAIN } from './reset.js';
import type { Random } from './random.js';
import type { SeedServices } from './services.js';
import type { SeedStore, SeedSupplier, SeedWarehouse } from './seed-types.js';

export interface Network {
  admin: AuthenticatedUser;
  warehouses: SeedWarehouse[];
  stores: SeedStore[];
  couriers: AuthenticatedUser[];
  suppliers: SeedSupplier[];
}

/**
 * Locations with the stores' delivery zones and schedules, staff and
 * suppliers, in this order (staff need location ids).
 */
export async function createNetwork(
  services: SeedServices,
  profile: SeedProfile,
  random: Random,
  password: string,
  /** Locale of the English translations (as in LOCALES), or null for none. */
  en: string | null,
): Promise<Network> {
  const created = [];
  for (const draft of buildLocations(profile, random)) {
    const location = await services.locations.create(
      createLocationRequestSchema.parse(draft),
    );
    if (en) {
      await services.locations.update(
        location.id,
        updateLocationRequestSchema.parse({
          translations: { [en]: { name: draft.nameEn } },
        }),
      );
    }
    created.push(location);
  }
  const warehouses: SeedWarehouse[] = created
    .filter((l) => l.kind === 'warehouse')
    .map((l) => ({ id: l.id, name: l.name, storeIds: [] }));
  const storeRows = created.filter((l) => l.kind === 'store');
  for (const row of storeRows) {
    await services.deliveryZones.replace(row.id, DELIVERY_ZONES);
    await services.deliverySlots.replaceSchedule(row.id, DELIVERY_SCHEDULE);
  }

  const newStaff = async (
    email: string,
    role: 'admin' | 'florist' | 'courier',
    locationIds: string[],
  ): Promise<AuthenticatedUser> => {
    const input = createStaffRequestSchema.parse({
      email: `${email}@${SEED_STAFF_DOMAIN}`,
      name: role === 'admin' ? 'Адміністратор Мережі' : staffName(random),
      role,
      locationIds,
    });
    const user = await services.users.create({
      ...input,
      password,
    });
    return toAuthenticatedUser(user, user.locationIds);
  };

  const admin = await newStaff('admin', 'admin', []);
  const stores: SeedStore[] = [];
  let floristNumber = 0;
  for (const [i, row] of storeRows.entries()) {
    const warehouse = warehouses[i % warehouses.length];
    warehouse.storeIds.push(row.id);
    const florists: AuthenticatedUser[] = [];
    for (let n = 0; n < profile.floristsPerStore; n++) {
      florists.push(
        await newStaff(`florist.${++floristNumber}`, 'florist', [row.id]),
      );
    }
    stores.push({
      id: row.id,
      name: row.name,
      warehouseId: warehouse.id,
      florists,
    });
  }
  const couriers: AuthenticatedUser[] = [];
  for (let n = 0; n < profile.couriers; n++) {
    const served = stores.filter((_, i) => i % profile.couriers === n);
    couriers.push(
      await newStaff(
        `courier.${n + 1}`,
        'courier',
        served.map((s) => s.id),
      ),
    );
  }

  const suppliers: SeedSupplier[] = [];
  for (const { groups, ...draft } of buildSuppliers(profile, random)) {
    const row = await services.suppliers.create(
      createSupplierRequestSchema.parse(draft),
    );
    suppliers.push({ id: row.id, name: row.name, groups });
  }
  return { admin, warehouses, stores, couriers, suppliers };
}
