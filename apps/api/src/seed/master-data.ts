import { createCatalog } from './master-catalog.js';
import { createNetwork } from './master-network.js';
import type { SeedProfile } from './profiles.js';
import type { Random } from './random.js';
import type { MasterData } from './seed-types.js';
import type { SeedServices } from './services.js';

/**
 * Locations, staff, suppliers, option types, taxonomies, products and
 * bouquet recipes, in this order, all through the services. Every input goes
 * through the zod schema of its HTTP contract first: the seed bypasses HTTP,
 * which is where those rules (duplicates, bounds, formats) are enforced.
 */
export async function createMasterData(
  services: SeedServices,
  profile: SeedProfile,
  random: Random,
  staffPassword: string,
): Promise<MasterData & { kits: number }> {
  const network = await createNetwork(
    services,
    profile,
    random.fork('network'),
    staffPassword,
  );
  const catalog = await createCatalog(
    services,
    profile.catalog,
    random.fork('catalog'),
  );
  return { ...network, variants: catalog.variants, kits: catalog.kits };
}
