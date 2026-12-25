import { randomUUID } from 'node:crypto';
import { updateContentPageRequestSchema } from '../content/content.contract.js';
import type { PageContent } from '../content/content-blocks.js';
import {
  type BlockDraft,
  draftFrom,
  PAGE_TEMPLATES,
} from '../content/page-templates.js';
import {
  contentSlugs,
  type ContentSeedContext,
  createPage,
  idOf,
  publishPage,
  saveVersions,
  type SeedTexts,
  versionsOf,
} from './content-writer.js';
import type { SeedServices } from './services.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface PageText {
  title: string;
  seoDescription?: string;
  /** `photo` is the id of the photo of the page, when it has one. */
  blocks: (photo: string) => BlockDraft[];
}

interface PageSeed extends SeedTexts<PageText> {
  slug: string;
  /** The page has a photo for its blocks. */
  photo?: true;
  /** `null` leaves the page a draft; a number of days schedules it. */
  publishInDays: number | null;
}

/** `taxon` is the category whose products the pages show. */
function pageSeeds(taxon: string): PageSeed[] {
  return [
    {
      // Every kind of block, in both languages.
      slug: 'flower-guide',
      photo: true,
      publishInDays: 0,
      uk: {
        title: 'Як обрати букет',
        seoDescription:
          'Які квіти подарувати, скільки вони стоять і як за ними доглядати.',
        blocks: (photo) => [
          {
            type: 'text',
            title: null,
            body: 'Букет обирають **за приводом**, *за сезоном* і за тим, де він стоятиме.\n\n- на день народження — яскраві змішані букети;\n- на побачення — [троянди](/products?q=троянда);\n- у подяку — щось невелике.\n\n> Не знаєте, що обрати? Флорист магазину допоможе.',
          },
          {
            type: 'photo',
            mediaId: photo,
            alt: 'Букет на столі флориста',
            caption: 'Букет збирають у магазині в день видачі',
          },
          {
            type: 'products',
            title: 'Троянди',
            taxonId: taxon,
          },
          {
            type: 'cards',
            title: 'Де забрати',
            items: [
              {
                label: 'У магазині',
                text: 'Оберіть найближчий',
                href: '/stores',
                tone: 'sky',
                mediaId: photo,
              },
              {
                label: 'З доставкою',
                text: 'Кур’єр привезе у вибраний час',
                href: '/products',
                tone: 'love',
                mediaId: null,
              },
            ],
          },
          {
            type: 'steps',
            title: 'Перший тиждень букета',
            tone: 'birthday',
            items: [
              {
                drawing: 'fresh',
                title: 'День перший',
                text: 'Підріжте стебла навскіс і поставте у чисту вазу.',
              },
              {
                drawing: 'water',
                title: 'Щодня',
                text: 'Міняйте воду й тримайте вазу подалі від сонця.',
              },
              {
                drawing: 'trim',
                title: 'За кілька днів',
                text: 'Підріжте стебла ще раз і приберіть зів’яле листя.',
              },
            ],
          },
          {
            type: 'facts',
            tables: [
              {
                title: 'Скільки стоять квіти',
                rows: [
                  { name: 'Троянди', note: null, value: '7–10 днів' },
                  { name: 'Хризантеми', note: 'кущові', value: '14–20 днів' },
                  { name: 'Тюльпани', note: null, value: '5–7 днів' },
                ],
              },
            ],
          },
          {
            type: 'questions',
            title: 'Питання',
            items: [
              {
                ask: 'Чи додавати цукор у воду?',
                answer: 'Краще підживлення для зрізаних квітів із магазину.',
              },
              {
                ask: 'Чому троянда опустила голову?',
                answer: 'Їй бракує води: підріжте стебло під водою.',
              },
            ],
          },
          {
            type: 'banner',
            title: 'Зберіть свій букет',
            text: 'Почніть із квітів, які є сьогодні',
            link: { label: 'До каталогу', href: '/products' },
            tone: 'love',
            mediaId: null,
            place: 'light',
          },
        ],
      },
      en: {
        title: 'How to choose a bouquet',
        seoDescription:
          'Which flowers to give, how long they last and how to care for them.',
        blocks: (photo) => [
          {
            type: 'text',
            title: null,
            body: 'Choose a bouquet **by the occasion**, *by the season* and by the place it will stand in.\n\n- a birthday: bright mixed bouquets;\n- a date: [roses](/products?q=rose);\n- a thank you: something small.\n\n> Not sure what to choose? The florist of the store will help.',
          },
          {
            type: 'photo',
            mediaId: photo,
            alt: 'A bouquet on the florist’s table',
            caption: 'The store makes a bouquet on the day it is handed over',
          },
          { type: 'products', title: 'Roses', taxonId: taxon },
          {
            type: 'cards',
            title: 'Where to get it',
            items: [
              {
                label: 'In a store',
                text: 'Choose the nearest one',
                href: '/stores',
                tone: 'sky',
                mediaId: photo,
              },
              {
                label: 'With delivery',
                text: 'A courier brings it at the time you choose',
                href: '/products',
                tone: 'love',
                mediaId: null,
              },
            ],
          },
          {
            type: 'steps',
            title: 'The first week of a bouquet',
            tone: 'birthday',
            items: [
              {
                drawing: 'fresh',
                title: 'Day one',
                text: 'Cut the stems at an angle and use a clean vase.',
              },
              {
                drawing: 'water',
                title: 'Every day',
                text: 'Change the water and keep the vase out of the sun.',
              },
              {
                drawing: 'trim',
                title: 'In a few days',
                text: 'Cut the stems again and take off the withered leaves.',
              },
            ],
          },
          {
            type: 'facts',
            tables: [
              {
                title: 'How long flowers last',
                rows: [
                  { name: 'Roses', note: null, value: '7–10 days' },
                  {
                    name: 'Chrysanthemums',
                    note: 'spray',
                    value: '14–20 days',
                  },
                  { name: 'Tulips', note: null, value: '5–7 days' },
                ],
              },
            ],
          },
          {
            type: 'questions',
            title: 'Questions',
            items: [
              {
                ask: 'Should I add sugar to the water?',
                answer: 'Food for cut flowers from the store works better.',
              },
              {
                ask: 'Why does a rose hang its head?',
                answer: 'It lacks water: cut the stem under water.',
              },
            ],
          },
          {
            type: 'banner',
            title: 'Make your own bouquet',
            text: 'Start with the flowers we have today',
            link: { label: 'To the catalog', href: '/products' },
            tone: 'love',
            mediaId: null,
            place: 'light',
          },
        ],
      },
    },
    {
      slug: 'wrapping',
      publishInDays: 0,
      mainOnly: true,
      uk: {
        title: 'Пакування',
        blocks: () => [
          {
            type: 'text',
            title: 'Яке буває',
            body: 'Крафтовий папір, плівка або капелюшна коробка. Флорист підбере його до букета.',
          },
        ],
      },
      en: {
        title: 'Wrapping',
        blocks: () => [
          {
            type: 'text',
            title: 'What there is',
            body: 'Kraft paper, film or a hat box. The florist matches it to the bouquet.',
          },
        ],
      },
    },
    {
      slug: 'winter-flowers',
      publishInDays: 30,
      mainOnly: true,
      uk: {
        title: 'Зимові квіти',
        blocks: () => [
          {
            type: 'text',
            title: null,
            body: 'Амариліс, анемони та гілки хвої: що стоїть узимку найдовше.',
          },
        ],
      },
      en: {
        title: 'Winter flowers',
        blocks: () => [
          {
            type: 'text',
            title: null,
            body: 'Amaryllis, anemones and fir branches: what lasts longest in winter.',
          },
        ],
      },
    },
    {
      // Unfinished on purpose: publishing it is refused.
      slug: 'wedding-flowers',
      publishInDays: null,
      mainOnly: true,
      uk: {
        title: 'Квіти на весілля',
        blocks: () => [
          { type: 'text', title: 'З чого почати', body: '' },
          { type: 'photo', mediaId: null, alt: null, caption: null },
        ],
      },
      en: {
        title: 'Flowers for a wedding',
        blocks: () => [
          { type: 'text', title: 'Where to start', body: '' },
          { type: 'photo', mediaId: null, alt: null, caption: null },
        ],
      },
    },
  ];
}

const contentOf = (
  { title, seoDescription, blocks }: PageText,
  photo: string,
) => ({
  title,
  seoTitle: null,
  seoDescription: seoDescription ?? null,
  blocks: blocks(photo).map((block) => ({ ...block, id: randomUUID() })),
});

/**
 * Content pages (CNT-01) in every state: two published, one that waits for
 * its time and one unfinished draft; and the information pages of the
 * footer. Existing pages stay as they are.
 */
export async function createContentPages(
  services: SeedServices,
  context: ContentSeedContext,
): Promise<void> {
  const existing = await contentSlugs(services, 'page');
  for (const seed of pageSeeds(idOf(context.taxons, 'flowers.roses'))) {
    const { slug, publishInDays } = seed;
    if (existing.has(slug)) continue;
    const versions = versionsOf(seed, context.languages);
    const page = await createPage(services, context, {
      slug,
      title: versions[0][1].title,
    });
    const photo = seed.photo
      ? (
          await services.contentMedia.upload(
            page.id,
            await context.photo(slug, 'bouquets'),
          )
        ).id
      : '';
    const saved = await saveVersions(
      services,
      context,
      page,
      versions.map(([locale, text]) => [locale, contentOf(text, photo)]),
    );
    if (publishInDays === null) continue;
    await publishPage(
      services,
      context,
      saved,
      publishInDays > 0
        ? new Date(Date.now() + publishInDays * DAY_MS)
        : undefined,
    );
  }
  await createInformationPages(services, context, existing);
}

/** The examples of a template taken as they are, which a person would check one by one. */
const withExamples = (content: PageContent) =>
  JSON.parse(JSON.stringify(content), (_key, value: unknown) =>
    typeof value === 'string' ? value.replace(/\[\[|\]\]/g, '') : value,
  ) as PageContent;

/** Delivery, returns, contacts (CNT-03): live pages from the templates, linked in the footer. */
async function createInformationPages(
  services: SeedServices,
  context: ContentSeedContext,
  existing: ReadonlyMap<string, string>,
): Promise<void> {
  for (const [index, template] of PAGE_TEMPLATES.entries()) {
    if (existing.has(template)) continue;
    const page = await createPage(services, context, {
      slug: template,
      title: draftFrom(template, context.languages).base.title,
      template,
    });
    const { base, translations } = page.draft;
    const saved = await saveVersions(services, context, page, [
      [null, withExamples(base)],
      ...Object.entries(translations).map(
        ([locale, content]) => [locale, withExamples(content)] as const,
      ),
    ]);
    await publishPage(services, context, saved);
    await services.contentPages.update(
      context.author,
      page.id,
      updateContentPageRequestSchema.parse({ footerPosition: index + 1 }),
    );
  }
}
