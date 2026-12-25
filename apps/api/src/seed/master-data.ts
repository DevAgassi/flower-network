import { exactLocale } from '@flower/i18n';
import { createCatalog } from './master-catalog.js';
import { createArticles } from './master-articles.js';
import { createContentPages } from './master-content.js';
import { createHolidays } from './master-holidays.js';
import { createNews } from './master-news.js';
import { createPromotions } from './master-promotions.js';
import { createNetwork } from './master-network.js';
import type { SeedProfile } from './profiles.js';
import type { Random } from './random.js';
import type { MasterData } from './seed-types.js';
import type { SeedServices } from './services.js';

/**
 * Locations, staff, suppliers, option types, taxonomies, products, bouquet
 * recipes, promotions and content pages, in this order, all through the services. Every input goes
 * through the zod schema of its HTTP contract first: the seed bypasses HTTP,
 * which is where those rules (duplicates, bounds, formats) are enforced.
 */
export async function createMasterData(
  services: SeedServices,
  profile: SeedProfile,
  random: Random,
  staffPassword: string,
): Promise<MasterData & { kits: number }> {
  // English translations (PLT-16): not in tiny, and only when LOCALES has en.
  const en =
    profile.name === 'tiny'
      ? null
      : (exactLocale('en', services.contentLocales.locales) ?? null);
  const network = await createNetwork(
    services,
    profile,
    random.fork('network'),
    staffPassword,
    en,
  );
  const catalog = await createCatalog(
    services,
    profile.catalog,
    random.fork('catalog'),
    en,
  );
  await createPromotions(services, catalog.taxons);
  await createContentPages(services, network.admin, catalog.taxons, en);
  const articles = await createArticles(services, network.admin, catalog, en);
  await createHolidays(services, catalog.taxons, articles);
  await createNews(services, network.admin, en);
  return { ...network, variants: catalog.variants, kits: catalog.kits };
}
