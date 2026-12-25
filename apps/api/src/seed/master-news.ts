import {
  type ArticleText,
  articleContent,
  contentSlugs,
  type ContentSeedContext,
  createPage,
  publishPage,
  saveVersions,
  type SeedTexts,
  versionsOf,
} from './content-writer.js';
import type { SeedServices } from './services.js';

interface NewsSeed extends SeedTexts<ArticleText> {
  slug: string;
  cover?: true;
  draft?: true;
}

const NEWS: NewsSeed[] = [
  {
    slug: 'holiday-hours',
    uk: {
      title: 'Як ми працюємо на свята',
      summary: '31 грудня магазини зачиняються о 18:00, 1 січня — вихідний.',
      body: 'Замовлення з доставкою на 31 грудня приймаємо до 15:00.\n\nВід 2 січня магазини працюють за звичайним розкладом.',
    },
    en: {
      title: 'Our hours on the holidays',
      summary:
        'On 31 December the stores close at 18:00, 1 January is a day off.',
      body: 'We take orders with delivery on 31 December until 15:00.\n\nFrom 2 January the stores keep their usual hours.',
    },
  },
  {
    slug: 'courier-on-sundays',
    cover: true,
    uk: {
      title: 'Курʼєр працює й у неділю',
      summary: 'Відтепер букет можна отримати будь-якого дня тижня.',
      body: 'Оберіть недільний час доставки під час оформлення замовлення. Вартість така сама, як у будні.',
    },
    en: {
      title: 'Couriers work on Sundays too',
      summary: 'From now on a bouquet can arrive on any day of the week.',
      body: 'Choose a Sunday slot at the checkout. The price is the same as on weekdays.',
    },
  },
  {
    slug: 'first-peonies',
    draft: true,
    mainOnly: true,
    uk: {
      title: 'Перші півонії',
      summary: 'Чекаємо в травні.',
      body: 'Чернетка: уточнити дату поставки.',
    },
    en: {
      title: 'The first peonies',
      summary: 'Expected in May.',
      body: 'Draft: check the delivery date.',
    },
  },
];

/**
 * News of the network (CNT-06): with a cover, without one, and a draft.
 * Existing ones stay as they are.
 */
export async function createNews(
  services: SeedServices,
  context: ContentSeedContext,
): Promise<void> {
  const existing = await contentSlugs(services, 'news');
  for (const seed of NEWS) {
    const { slug, cover, draft } = seed;
    if (existing.has(slug)) continue;
    const versions = versionsOf(seed, context.languages);
    const page = await createPage(services, context, {
      kind: 'news',
      slug,
      title: versions[0][1].title,
    });
    const coverId = cover
      ? (
          await services.contentMedia.upload(
            page.id,
            await context.photo(slug, 'bouquets'),
          )
        ).id
      : null;
    const saved = await saveVersions(
      services,
      context,
      page,
      versions.map(([locale, text]) => [locale, articleContent(text, coverId)]),
    );
    if (!draft) await publishPage(services, context, saved);
  }
}
