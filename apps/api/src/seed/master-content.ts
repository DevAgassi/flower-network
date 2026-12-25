import { randomUUID } from 'node:crypto';
import {
  createContentPageRequestSchema,
  publishRequestSchema,
  saveDraftRequestSchema,
  updateContentPageRequestSchema,
} from '../content/content.contract.js';
import type { PageContent } from '../content/content-blocks.js';
import {
  type BlockDraft,
  draftFrom,
  PAGE_TEMPLATES,
} from '../content/page-templates.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { placeholderPhoto } from './placeholder-photo.js';
import type { SeedServices } from './services.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface VersionSeed {
  title: string;
  seoDescription?: string;
  /** `photo` is the id of the photo of the page, when it has one. */
  blocks: (photo: string) => BlockDraft[];
}

interface PageSeed {
  slug: string;
  /** The page has a photo for its blocks. */
  photo?: true;
  base: VersionSeed;
  en?: VersionSeed;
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
      base: {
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
            body: 'Choose a bouquet **by the occasion**, *by the season* and by the place it will stand in.\n\n- a birthday: bright mixed bouquets;\n- a date: [roses](/products?q=rose);\n- a thank you: something small.',
          },
          {
            type: 'photo',
            mediaId: photo,
            alt: 'A bouquet on the florist’s table',
            caption: null,
          },
          { type: 'products', title: 'Roses', taxonId: taxon },
        ],
      },
    },
    {
      // Only the default language: English shows it with a note.
      slug: 'wrapping',
      publishInDays: 0,
      base: {
        title: 'Пакування',
        blocks: () => [
          {
            type: 'text',
            title: 'Яке буває',
            body: 'Крафтовий папір, плівка або капелюшна коробка. Флорист підбере його до букета.',
          },
        ],
      },
    },
    {
      slug: 'winter-flowers',
      publishInDays: 30,
      base: {
        title: 'Зимові квіти',
        blocks: () => [
          {
            type: 'text',
            title: null,
            body: 'Амариліс, анемони та гілки хвої: що стоїть узимку найдовше.',
          },
        ],
      },
    },
    {
      // Unfinished on purpose: publishing it is refused.
      slug: 'wedding-flowers',
      publishInDays: null,
      base: {
        title: 'Квіти на весілля',
        blocks: () => [
          { type: 'text', title: 'З чого почати', body: '' },
          { type: 'photo', mediaId: null, alt: null, caption: null },
        ],
      },
    },
  ];
}

const contentOf = (
  { title, seoDescription, blocks }: VersionSeed,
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
 * footer. Returns how many there are.
 */
export async function createContentPages(
  services: SeedServices,
  admin: AuthenticatedUser,
  /** Taxon path (`flowers.roses`) -> taxon id, from the catalog. */
  taxons: ReadonlyMap<string, string>,
  /** Locale of the English versions (as in LOCALES), or null for none. */
  en: string | null,
): Promise<number> {
  const taxon = taxons.get('flowers.roses');
  if (!taxon) throw new Error('The seed catalog has no flowers.roses taxon');
  const { contentPages, contentMedia } = services;
  const seeds = pageSeeds(taxon);
  for (const {
    slug,
    photo: hasPhoto,
    base,
    en: english,
    publishInDays,
  } of seeds) {
    let { page } = await contentPages.create(
      admin,
      createContentPageRequestSchema.parse({ slug, title: base.title }),
    );
    const photo = hasPhoto
      ? (await contentMedia.upload(page.id, await placeholderPhoto(slug))).id
      : '';
    const save = async (locale: string | null, version: VersionSeed) => {
      ({ page } = await contentPages.saveDraft(
        admin,
        page.id,
        locale,
        saveDraftRequestSchema.parse({
          version: page.draftVersion,
          content: contentOf(version, photo),
        }),
      ));
    };
    await save(null, base);
    if (en && english) await save(en, english);
    if (publishInDays === null) continue;
    await contentPages.publish(
      admin,
      page.id,
      publishRequestSchema.parse({
        version: page.draftVersion,
        ...(publishInDays > 0 && {
          publishAt: new Date(
            Date.now() + publishInDays * DAY_MS,
          ).toISOString(),
        }),
      }),
    );
  }
  await createInformationPages(services, admin);
  return seeds.length + PAGE_TEMPLATES.length;
}

/** The examples of a template taken as they are, which a person would check one by one. */
const withExamples = (content: PageContent) =>
  JSON.parse(JSON.stringify(content), (_key, value: unknown) =>
    typeof value === 'string' ? value.replace(/\[\[|\]\]/g, '') : value,
  ) as PageContent;

/** Delivery, returns, contacts (CNT-03): live pages from the templates, linked in the footer. */
async function createInformationPages(
  { contentPages }: SeedServices,
  admin: AuthenticatedUser,
): Promise<void> {
  for (const [index, template] of PAGE_TEMPLATES.entries()) {
    const { title } = draftFrom(template, { main: 'uk', others: [] }).base;
    let { page } = await contentPages.create(
      admin,
      createContentPageRequestSchema.parse({ slug: template, title, template }),
    );
    const { base, translations } = page.draft;
    const versions: [string | null, PageContent][] = [
      [null, base],
      ...Object.entries(translations),
    ];
    for (const [locale, content] of versions) {
      ({ page } = await contentPages.saveDraft(
        admin,
        page.id,
        locale,
        saveDraftRequestSchema.parse({
          version: page.draftVersion,
          content: withExamples(content),
        }),
      ));
    }
    await contentPages.publish(
      admin,
      page.id,
      publishRequestSchema.parse({ version: page.draftVersion }),
    );
    await contentPages.update(
      admin,
      page.id,
      updateContentPageRequestSchema.parse({ footerPosition: index + 1 }),
    );
  }
}
