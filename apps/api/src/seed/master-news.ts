import { randomUUID } from 'node:crypto';
import {
  createContentPageRequestSchema,
  publishRequestSchema,
  saveDraftRequestSchema,
} from '../content/content.contract.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { placeholderPhoto } from './placeholder-photo.js';
import type { SeedServices } from './services.js';

interface VersionSeed {
  title: string;
  summary: string;
  /** Markdown. */
  body: string;
}

interface NewsSeed {
  slug: string;
  cover?: true;
  draft?: true;
  base: VersionSeed;
  en?: VersionSeed;
}

const NEWS: NewsSeed[] = [
  {
    slug: 'holiday-hours',
    base: {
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
    base: {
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
    base: {
      title: 'Перші півонії',
      summary: 'Чекаємо в травні.',
      body: 'Чернетка: уточнити дату поставки.',
    },
  },
];

/** News of the network (CNT-06): with a cover, without one, and a draft. */
export async function createNews(
  { contentPages, contentMedia }: SeedServices,
  admin: AuthenticatedUser,
  /** Locale of the English versions (as in LOCALES), or null for none. */
  en: string | null,
): Promise<void> {
  for (const { slug, cover, draft, base, en: english } of NEWS) {
    let { page } = await contentPages.create(
      admin,
      createContentPageRequestSchema.parse({
        kind: 'news',
        slug,
        title: base.title,
      }),
    );
    const coverId = cover
      ? (await contentMedia.upload(page.id, await placeholderPhoto(slug))).id
      : null;
    const versions: [string | null, VersionSeed][] = [[null, base]];
    if (en && english) versions.push([en, english]);
    for (const [locale, { title, summary, body }] of versions) {
      ({ page } = await contentPages.saveDraft(
        admin,
        page.id,
        locale,
        saveDraftRequestSchema.parse({
          version: page.draftVersion,
          content: {
            title,
            seoTitle: null,
            seoDescription: null,
            summary,
            coverId,
            blocks: [{ type: 'text', id: randomUUID(), title: null, body }],
          },
        }),
      ));
    }
    if (draft) continue;
    await contentPages.publish(
      admin,
      page.id,
      publishRequestSchema.parse({ version: page.draftVersion }),
    );
  }
}
