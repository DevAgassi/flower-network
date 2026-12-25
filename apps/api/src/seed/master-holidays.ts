import {
  createHolidayRequestSchema,
  updateHolidayRequestSchema,
} from '../content/holidays.contract.js';
import type { SeedServices } from './services.js';

/** What the ready holidays lead to: a category, an article of the blog, both. */
const LINKS: Record<string, { taxon?: string; article?: string }> = {
  'valentines-day': { taxon: 'occasion.love', article: 'how-many-flowers' },
  'womens-day': { taxon: 'flowers', article: 'what-rose-colours-mean' },
  'teachers-day': { taxon: 'occasion.thanks' },
};

/**
 * The holiday calendar (CNT-05): the ready list of the country, some of it
 * linked and one entry hidden, and a day of the network itself.
 */
export async function createHolidays(
  { holidays }: SeedServices,
  taxons: ReadonlyMap<string, string>,
  articles: ReadonlyMap<string, string>,
): Promise<void> {
  await holidays.addReady();
  const { items } = await holidays.list();
  for (const [code, { taxon, article }] of Object.entries(LINKS)) {
    await holidays.update(
      idOf(items, code),
      updateHolidayRequestSchema.parse({
        ...(taxon && { taxonId: known(taxons, taxon) }),
        ...(article && { articleId: known(articles, article) }),
      }),
    );
  }
  await holidays.update(
    idOf(items, 'trinity'),
    updateHolidayRequestSchema.parse({ shown: false }),
  );
  await holidays.create(
    createHolidayRequestSchema.parse({
      name: 'День народження мережі',
      description: 'Дарунок до кожного букета, замовленого цього дня.',
      rule: { type: 'fixed', month: 9, day: 15 },
      taxonId: known(taxons, 'flowers'),
    }),
  );
}

function idOf(
  items: readonly { id: string; code: string | null }[],
  code: string,
): string {
  const holiday = items.find((item) => item.code === code);
  if (!holiday) throw new Error(`The ready list has no ${code}`);
  return holiday.id;
}

function known(ids: ReadonlyMap<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) throw new Error(`The seed has no ${key}`);
  return id;
}
