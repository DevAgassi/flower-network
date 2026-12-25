import { randomUUID } from 'node:crypto';
import {
  createContentTopicRequestSchema,
  updateContentTopicRequestSchema,
} from '../content/articles.contract.js';
import {
  createContentPageRequestSchema,
  publishRequestSchema,
  saveDraftRequestSchema,
  updateContentPageRequestSchema,
} from '../content/content.contract.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import type { CatalogResult } from './master-catalog.js';
import { placeholderPhoto } from './placeholder-photo.js';
import type { SeedServices } from './services.js';

type TopicSeed = [slug: string, name: string, nameEn: string];

const RUBRICS: TopicSeed[] = [
  ['care', 'Догляд', 'Care'],
  ['choosing', 'Як обрати', 'Choosing'],
  ['meanings', 'Значення квітів', 'Meanings'],
];

/** The storefront lets search engines index a tag from five articles: `bouquets` has them. */
const TAGS: TopicSeed[] = [
  ['bouquets', 'Букети', 'Bouquets'],
  ['roses', 'Троянди', 'Roses'],
  ['home', 'Для дому', 'For home'],
  ['gifts', 'Подарунки', 'Gifts'],
];

interface VersionSeed {
  title: string;
  summary: string;
  /** Markdown. */
  body: string;
}

interface ArticleSeed {
  slug: string;
  rubric: string;
  tags: string[];
  /** Taxon paths. */
  taxons: string[];
  /** Taxon path whose first products the article shows. */
  products?: string;
  base: VersionSeed;
  en?: VersionSeed;
  draft?: true;
}

const ARTICLES: ArticleSeed[] = [
  {
    slug: 'how-to-keep-roses',
    rubric: 'care',
    tags: ['bouquets', 'roses', 'home'],
    taxons: ['flowers.roses'],
    products: 'flowers.roses',
    base: {
      title: 'Як зберегти троянди довше',
      summary: 'П’ять звичок, з якими букет стоїть до десяти днів.',
      body: 'Троянда п’є багато, тому головне — **чиста вода**.\n\n1. Підріжте стебла навскіс.\n2. Приберіть листя, яке торкається води.\n3. Міняйте воду щодня.\n4. Тримайте вазу подалі від батареї та фруктів.\n5. Підрізайте стебла кожні два дні.',
    },
    en: {
      title: 'How to keep roses longer',
      summary: 'Five habits that keep a bouquet for up to ten days.',
      body: 'A rose drinks a lot, so **clean water** comes first.\n\n1. Cut the stems at an angle.\n2. Take off the leaves that touch the water.\n3. Change the water every day.\n4. Keep the vase away from a radiator and fruit.\n5. Cut the stems again every two days.',
    },
  },
  {
    slug: 'first-day-of-a-bouquet',
    rubric: 'care',
    tags: ['bouquets', 'home'],
    taxons: ['flowers'],
    base: {
      title: 'Перший день букета вдома',
      summary: 'Що зробити одразу, щоб квіти відпочили після дороги.',
      body: 'Дайте букету годину в прохолоді, потім поставте його у вазу з водою кімнатної температури.\n\nУпаковку зніміть: під плівкою збирається волога.',
    },
  },
  {
    slug: 'bouquet-for-a-birthday',
    rubric: 'choosing',
    tags: ['bouquets', 'gifts'],
    taxons: ['occasion.birthday'],
    base: {
      title: 'Букет на день народження',
      summary: 'Як обрати квіти, коли не знаєте улюблених.',
      body: 'Змішаний букет — безпечний вибір. Зверніть увагу на **колір**, який людина носить, і на розмір: великий букет незручно везти додому.',
    },
    en: {
      title: 'A bouquet for a birthday',
      summary: 'How to choose flowers when you do not know the favourite ones.',
      body: 'A mixed bouquet is a safe choice. Look at the **colour** the person wears and at the size: a big bouquet is hard to carry home.',
    },
  },
  {
    slug: 'how-many-flowers',
    rubric: 'choosing',
    tags: ['bouquets', 'gifts', 'roses'],
    taxons: ['flowers.roses', 'occasion.love'],
    products: 'flowers.roses',
    base: {
      title: 'Скільки квітів дарувати',
      summary: 'Парна чи непарна кількість і коли це має значення.',
      body: 'В Україні на свято дарують **непарну** кількість. У великому букеті, від двох десятків стебел, це вже не важливо.',
    },
  },
  {
    slug: 'what-rose-colours-mean',
    rubric: 'meanings',
    tags: ['bouquets', 'roses'],
    taxons: ['flowers.roses'],
    base: {
      title: 'Що означає колір троянд',
      summary: 'Червоні, білі, рожеві: про що говорить кожен колір.',
      body: '- **червоні** — кохання;\n- **білі** — повага й початок;\n- **рожеві** — вдячність;\n- **жовті** — дружба.',
    },
  },
  {
    slug: 'spring-bulbs',
    rubric: 'meanings',
    tags: ['home'],
    taxons: ['flowers'],
    draft: true,
    base: {
      title: 'Весняні цибулинні',
      summary: 'Тюльпани, нарциси та гіацинти.',
      body: 'Чернетка: доповнити навесні.',
    },
  },
];

/**
 * The blog (CNT-04): rubrics, tags, five live articles and a draft, linked
 * with categories and products of the catalog. Returns the id of each by its slug.
 */
export async function createArticles(
  services: SeedServices,
  admin: AuthenticatedUser,
  catalog: Pick<CatalogResult, 'taxons' | 'products'>,
  /** Locale of the English versions (as in LOCALES), or null for none. */
  en: string | null,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const { contentPages, contentMedia } = services;
  const rubrics = await createTopics(services, 'rubric', RUBRICS, en);
  const tags = await createTopics(services, 'tag', TAGS, en);
  for (const seed of ARTICLES) {
    const { slug, base } = seed;
    let { page } = await contentPages.create(
      admin,
      createContentPageRequestSchema.parse({
        kind: 'article',
        slug,
        title: base.title,
        rubricId: idOf(rubrics, seed.rubric),
      }),
    );
    ids.set(slug, page.id);
    const { id: coverId } = await contentMedia.upload(
      page.id,
      await placeholderPhoto(slug),
    );
    const versions: [string | null, VersionSeed][] = [[null, base]];
    if (en && seed.en) versions.push([en, seed.en]);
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
    await contentPages.update(
      admin,
      page.id,
      updateContentPageRequestSchema.parse({
        tagIds: seed.tags.map((tag) => idOf(tags, tag)),
        taxonIds: seed.taxons.map((path) => idOf(catalog.taxons, path)),
        productIds: seed.products
          ? (catalog.products.get(seed.products) ?? []).slice(0, 4)
          : [],
      }),
    );
    if (seed.draft) continue;
    await contentPages.publish(
      admin,
      page.id,
      publishRequestSchema.parse({ version: page.draftVersion }),
    );
  }
  return ids;
}

/** Returns the id of each topic by its slug. */
async function createTopics(
  { contentTopics }: SeedServices,
  kind: 'rubric' | 'tag',
  seeds: readonly TopicSeed[],
  en: string | null,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [position, [slug, name, nameEn]] of seeds.entries()) {
    const { id } = await contentTopics.create(
      createContentTopicRequestSchema.parse({ kind, slug, name, position }),
    );
    ids.set(slug, id);
    if (!en) continue;
    await contentTopics.update(
      id,
      updateContentTopicRequestSchema.parse({
        translations: { [en]: { name: nameEn } },
      }),
    );
  }
  return ids;
}

function idOf(ids: ReadonlyMap<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) throw new Error(`The seed has no ${key}`);
  return id;
}
