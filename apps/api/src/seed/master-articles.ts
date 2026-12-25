import {
  createContentTopicRequestSchema,
  updateContentTopicRequestSchema,
} from '../content/articles.contract.js';
import { updateContentPageRequestSchema } from '../content/content.contract.js';
import type { Languages } from '../content/ready-texts.js';
import {
  type ArticleText,
  articleContent,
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

interface ArticleSeed extends SeedTexts<ArticleText> {
  slug: string;
  rubric: string;
  tags: string[];
  /** Taxon paths; the cover comes from the first one. */
  taxons: string[];
  /** Taxon path whose first products the article shows. */
  products?: string;
  draft?: true;
}

const ARTICLES: ArticleSeed[] = [
  {
    slug: 'how-to-keep-roses',
    rubric: 'care',
    tags: ['bouquets', 'roses', 'home'],
    taxons: ['flowers.roses'],
    products: 'flowers.roses',
    uk: {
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
    mainOnly: true,
    uk: {
      title: 'Перший день букета вдома',
      summary: 'Що зробити одразу, щоб квіти відпочили після дороги.',
      body: 'Дайте букету годину в прохолоді, потім поставте його у вазу з водою кімнатної температури.\n\nУпаковку зніміть: під плівкою збирається волога.',
    },
    en: {
      title: 'The first day of a bouquet at home',
      summary: 'What to do at once so that the flowers rest after the road.',
      body: 'Give the bouquet an hour in a cool place, then put it in a vase with water at room temperature.\n\nTake the wrapping off: moisture gathers under the film.',
    },
  },
  {
    slug: 'bouquet-for-a-birthday',
    rubric: 'choosing',
    tags: ['bouquets', 'gifts'],
    taxons: ['occasion.birthday'],
    uk: {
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
    uk: {
      title: 'Скільки квітів дарувати',
      summary: 'Парна чи непарна кількість і коли це має значення.',
      body: 'В Україні на свято дарують **непарну** кількість. У великому букеті, від двох десятків стебел, це вже не важливо.',
    },
    en: {
      title: 'How many flowers to give',
      summary: 'An odd or an even number, and when it matters.',
      body: 'In Ukraine an **odd** number is given on a celebration. In a big bouquet, from two dozen stems, it no longer matters.',
    },
  },
  {
    slug: 'what-rose-colours-mean',
    rubric: 'meanings',
    tags: ['bouquets', 'roses'],
    taxons: ['flowers.roses'],
    uk: {
      title: 'Що означає колір троянд',
      summary: 'Червоні, білі, рожеві: про що говорить кожен колір.',
      body: '- **червоні** — кохання;\n- **білі** — повага й початок;\n- **рожеві** — вдячність;\n- **жовті** — дружба.',
    },
    en: {
      title: 'What the colours of roses mean',
      summary: 'Red, white, pink: what each colour says.',
      body: '- **red**: love;\n- **white**: respect and a beginning;\n- **pink**: gratitude;\n- **yellow**: friendship.',
    },
  },
  {
    slug: 'spring-bulbs',
    rubric: 'meanings',
    tags: ['home'],
    taxons: ['flowers'],
    draft: true,
    mainOnly: true,
    uk: {
      title: 'Весняні цибулинні',
      summary: 'Тюльпани, нарциси та гіацинти.',
      body: 'Чернетка: доповнити навесні.',
    },
    en: {
      title: 'Spring bulbs',
      summary: 'Tulips, daffodils and hyacinths.',
      body: 'Draft: to be finished in spring.',
    },
  },
];

/**
 * The blog (CNT-04): rubrics, tags, five live articles and a draft, linked
 * with categories and products of the catalog. Existing ones stay as they
 * are. Returns the id of each article by its slug.
 */
export async function createArticles(
  services: SeedServices,
  context: ContentSeedContext,
): Promise<Map<string, string>> {
  const { contentPages, contentMedia } = services;
  const { languages, taxons, products } = context;
  const rubrics = await createTopics(services, 'rubric', RUBRICS, languages);
  const tags = await createTopics(services, 'tag', TAGS, languages);
  const ids = await contentSlugs(services, 'article');
  for (const seed of ARTICLES) {
    const { slug } = seed;
    if (ids.has(slug)) continue;
    const versions = versionsOf(seed, languages);
    const page = await createPage(services, context, {
      kind: 'article',
      slug,
      title: versions[0][1].title,
      rubricId: idOf(rubrics, seed.rubric),
    });
    ids.set(slug, page.id);
    const { id: coverId } = await contentMedia.upload(
      page.id,
      await context.photo(slug, seed.taxons[0]),
    );
    const saved = await saveVersions(
      services,
      context,
      page,
      versions.map(([locale, text]) => [locale, articleContent(text, coverId)]),
    );
    await contentPages.update(
      context.author,
      page.id,
      updateContentPageRequestSchema.parse({
        tagIds: seed.tags.map((tag) => idOf(tags, tag)),
        taxonIds: seed.taxons.map((path) => idOf(taxons, path)),
        productIds: seed.products
          ? (products.get(seed.products) ?? []).slice(0, 4)
          : [],
      }),
    );
    if (!seed.draft) await publishPage(services, context, saved);
  }
  return ids;
}

/** Creates the missing topics; returns the id of each by its slug. */
async function createTopics(
  { contentTopics }: SeedServices,
  kind: 'rubric' | 'tag',
  seeds: readonly TopicSeed[],
  languages: Languages,
): Promise<Map<string, string>> {
  const existing = await contentTopics.list(kind);
  const ids = new Map(existing.map(({ slug, id }) => [slug, id]));
  for (const [position, [slug, uk, en]] of seeds.entries()) {
    if (ids.has(slug)) continue;
    const [[, name], ...others] = versionsOf({ uk, en }, languages);
    const { id } = await contentTopics.create(
      createContentTopicRequestSchema.parse({ kind, slug, name, position }),
    );
    ids.set(slug, id);
    if (!others.length) continue;
    await contentTopics.update(
      id,
      updateContentTopicRequestSchema.parse({
        translations: Object.fromEntries(
          others.map(([locale, text]) => [locale, { name: text }]),
        ),
      }),
    );
  }
  return ids;
}
