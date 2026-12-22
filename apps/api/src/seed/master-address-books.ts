import { asc, eq, isNotNull } from 'drizzle-orm';
import {
  saveAddressSchema,
  saveRecipientSchema,
} from '../customers/address-book.contract.js';
import { customers } from '../customers/customers.schema.js';
import type { Database } from '../database/database.module.js';
import { locations } from '../locations/locations.schema.js';
import { staffName } from './network-data.js';
import type { Random } from './random.js';
import type { SeedServices } from './services.js';
import {
  planAddress,
  planCourierPoint,
  planPhone,
} from './simulation/online-orders.js';

/** Inside the first delivery zone, so a saved address can be delivered to. */
const ADDRESS_RADIUS_M = 3000;
const LABELS = ['Дім', 'Робота'];

/**
 * The address books of the customers with a profile (IAM-06): one or two
 * addresses near a store and up to two recipients each. Customers without a
 * profile keep an empty book. Returns the number of saved entries.
 */
export async function createAddressBooks(
  services: SeedServices,
  db: Database,
  random: Random,
): Promise<number> {
  const owners = await db
    .select({ id: customers.id })
    .from(customers)
    .where(isNotNull(customers.name))
    .orderBy(asc(customers.email), asc(customers.verifiedPhone));
  const rows = await db
    .select({
      latitude: locations.latitude,
      longitude: locations.longitude,
    })
    .from(locations)
    .where(eq(locations.kind, 'store'))
    .orderBy(asc(locations.name));
  // Every seeded store has a point; the columns are nullable.
  const stores = rows.flatMap(({ latitude, longitude }) =>
    latitude !== null && longitude !== null ? [{ latitude, longitude }] : [],
  );
  let saved = 0;
  for (const { id } of owners) {
    for (const label of LABELS.slice(0, random.int(1, LABELS.length))) {
      const point = planCourierPoint(
        random.pick(stores),
        ADDRESS_RADIUS_M,
        random,
      );
      await services.addressBook.addAddress(
        id,
        saveAddressSchema.parse({
          label,
          address: planAddress(random),
          ...point,
        }),
      );
      saved += 1;
    }
    for (let i = random.int(0, 2); i > 0; i--) {
      await services.addressBook.addRecipient(
        id,
        saveRecipientSchema.parse({
          name: staffName(random),
          phone: planPhone(random),
        }),
      );
      saved += 1;
    }
  }
  return saved;
}
