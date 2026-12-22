import { asc } from 'drizzle-orm';
import { customers } from '../customers/customers.schema.js';
import type { Database } from '../database/database.module.js';
import type { Random } from './random.js';
import type { MasterData } from './seed-types.js';
import type { SeedServices } from './services.js';

const MAX_LINES = 3;
const MAX_QTY = 5;

/**
 * Open carts of customer accounts (IAM-07): every other customer left one to
 * three lines in the cart of the account, so signing in as `customer.1` shows
 * a cart on any device. Runs after the history, which orders from the same
 * carts. Returns the number of carts.
 */
export async function createAccountCarts(
  services: SeedServices,
  db: Database,
  master: Pick<MasterData, 'stores' | 'variants'>,
  random: Random,
): Promise<number> {
  const rows = await db
    .select({ id: customers.id })
    .from(customers)
    // Creation order: `customer.1` is the first.
    .orderBy(asc(customers.id));
  const ids = master.variants.map((v) => v.id);
  const visible = await services.catalog.storefrontVisible(ids);
  const prices = await services.catalog.sellingPrices(ids);
  const forSale = ids.filter((id) => visible.has(id) && prices.has(id));
  const owners = rows.filter((_, i) => i % 2 === 0);
  for (const { id: customerId } of owners) {
    await services.carts.open(customerId, random.pick(master.stores).id);
    for (const variantId of random.sample(forSale, random.int(1, MAX_LINES))) {
      await services.carts.setItem(
        { customerId },
        variantId,
        random.int(1, MAX_QTY),
      );
    }
  }
  return owners.length;
}
