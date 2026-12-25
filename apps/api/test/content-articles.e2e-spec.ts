// Uses the real PostgreSQL, Redis and S3 service (RustFS): run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, like } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  products,
  prices,
  productVariants,
  taxonomies,
  taxons,
} from '../src/catalog/catalog.schema.js';
import type {
  ContentTopicDto,
  ContentTopicListDto,
  StorefrontArticleDto,
  StorefrontArticlePageDto,
  StorefrontTopicsDto,
} from '../src/content/articles.contract.js';
import type {
  ContentPageDto,
  ContentPagePageDto,
  ContentPreviewDto,
  StorefrontContentPageDto,
  StorefrontContentPageListDto,
  StorefrontFooterDto,
} from '../src/content/content.contract.js';
import {
  contentPages,
  contentRevisions,
  contentTopics,
} from '../src/content/content.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';

/** Every address made here starts with the run's tag: easy cleanup. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;
const HOUR = 60 * 60 * 1000;

const content = (title: string, coverId: string | null = null) => ({
  title,
  seoTitle: null,
  seoDescription: null,
  summary: `About ${title}`,
  coverId,
  blocks: [{ type: 'text', id: randomUUID(), title: null, body: title }],
});

describe('Articles (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let locale: string;
  let png: Buffer;
  /** A rubric for the articles that need just any. */
  let rubric: ContentTopicDto;
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const server = () => request(app.getHttpServer());
  const as = (role: StaffRole) => {
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${tokens[role]}`);
    return {
      get: (url: string) => auth(server().get(url)),
      post: (url: string, body: object = {}) =>
        auth(server().post(url)).send(body),
      put: (url: string, body: object) => auth(server().put(url)).send(body),
      patch: (url: string, body: object) =>
        auth(server().patch(url)).send(body),
      delete: (url: string) => auth(server().delete(url)),
    };
  };
  const admin = () => as('admin');

  const topic = async (
    kind: 'rubric' | 'tag',
    name = 'Care',
  ): Promise<ContentTopicDto> => {
    const { body } = await admin()
      .post('/content/topics', { kind, slug: unique(), name })
      .expect(201);
    return body as ContentTopicDto;
  };
  const create = async (
    title = 'Peonies',
    rubricId = rubric.id,
  ): Promise<ContentPageDto> => {
    const { body } = await admin()
      .post('/content/pages', {
        kind: 'article',
        slug: unique(),
        title,
        rubricId,
      })
      .expect(201);
    return body as ContentPageDto;
  };
  const upload = async ({ id }: { id: string }): Promise<string> => {
    const { body } = await server()
      .post(`/content/pages/${id}/media`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .attach('file', png, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    return (body as { id: string }).id;
  };
  const save = (page: ContentPageDto, next: object, language?: string) =>
    admin().put(
      `/content/pages/${page.id}/draft${language ? `/${language}` : ''}`,
      { version: page.draftVersion, content: next },
    );
  const publish = (page: ContentPageDto, publishAt?: Date) =>
    admin().post(`/content/pages/${page.id}/publish`, {
      version: page.draftVersion,
      publishAt: publishAt?.toISOString(),
    });
  const patch = (page: ContentPageDto, changes: object) =>
    admin().patch(`/content/pages/${page.id}`, changes);
  const finished = async (title?: string, rubricId?: string) => {
    const page = await create(title, rubricId);
    const saved = await save(
      page,
      content(title ?? 'Peonies', await upload(page)),
    ).expect(200);
    return saved.body as ContentPageDto;
  };
  const createLive = async (title?: string, rubricId?: string) => {
    const { body } = await publish(await finished(title, rubricId)).expect(200);
    return body as ContentPageDto;
  };
  /** Moves the first revision of an article to a moment of the past. */
  const firstLiveAt = (page: ContentPageDto, at: Date) =>
    db
      .update(contentRevisions)
      .set({ publishAt: at })
      .where(
        and(
          eq(contentRevisions.pageId, page.id),
          eq(contentRevisions.number, 1),
        ),
      );
  const list = async (
    query: Record<string, string | number>,
  ): Promise<StorefrontArticlePageDto> => {
    const { body } = await server()
      .get('/storefront/articles')
      .query(query)
      .expect(200);
    return body as StorefrontArticlePageDto;
  };
  const titles = async (query: Record<string, string | number>) =>
    (await list(query)).items.map(({ title }) => title);
  const visit = (page: { slug: string }, language?: string) =>
    server()
      .get(`/storefront/articles/${page.slug}`)
      .query(language ? { locale: language } : {});
  const topics = async (language?: string) => {
    const { body } = await server()
      .get('/storefront/topics')
      .query(language ? { locale: language } : {})
      .expect(200);
    return body as StorefrontTopicsDto;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    locale = app.get(ContentLocales, { strict: false }).locales.at(-1)!;
    png = await sharp({
      create: { width: 8, height: 4, channels: 3, background: '#c8143c' },
    })
      .png()
      .toBuffer();
    for (const role of ['admin', 'florist'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-articles-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
    rubric = await topic('rubric', 'Any');
  });

  afterAll(async () => {
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    // Revisions, photos and links go with their page.
    await db.delete(contentPages).where(like(contentPages.slug, `${TAG}%`));
    await db.delete(contentTopics).where(like(contentTopics.slug, `${TAG}%`));
    const sold = db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${TAG}%`));
    const variantIds = db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(inArray(productVariants.productId, sold));
    await db.delete(prices).where(inArray(prices.variantId, variantIds));
    await db
      .delete(productVariants)
      .where(inArray(productVariants.productId, sold));
    await db.delete(products).where(like(products.slug, `${TAG}%`));
    const trees = db
      .select({ id: taxonomies.id })
      .from(taxonomies)
      .where(like(taxonomies.slug, `${TAG}%`));
    await db.delete(taxons).where(inArray(taxons.taxonomyId, trees));
    await db.delete(taxonomies).where(like(taxonomies.slug, `${TAG}%`));
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  });

  it('lets only those who manage content touch rubrics and tags', async () => {
    await server().get('/content/topics').expect(401);
    await as('florist').get('/content/topics').expect(403);
    await as('florist')
      .post('/content/topics', { kind: 'tag', slug: unique(), name: 'X' })
      .expect(403);
    await as('florist').delete(`/content/topics/${rubric.id}`).expect(403);
  });

  it('keeps rubrics and tags with their translations', async () => {
    const tag = await topic('tag', 'Roses');
    // One address in each kind.
    await admin()
      .post('/content/topics', { kind: 'tag', slug: tag.slug, name: 'Again' })
      .expect(409);
    await admin()
      .post('/content/topics', { kind: 'rubric', slug: tag.slug, name: 'Too' })
      .expect(201);
    const { body } = await admin()
      .patch(`/content/topics/${tag.id}`, {
        position: 3,
        translations: { [locale]: { name: 'Троянди' } },
      })
      .expect(200);
    expect(body).toMatchObject({
      name: 'Roses',
      position: 3,
      translations: { [locale]: { name: 'Троянди' } },
    });
    const all = await admin().get('/content/topics').expect(200);
    expect((all.body as ContentTopicListDto).items).toContainEqual(body);

    await admin()
      .patch(`/content/topics/${tag.id}`, {
        translations: { xx: { name: 'X' } },
      })
      .expect(400);
    await admin().delete(`/content/topics/${tag.id}`).expect(204);
    await admin().delete(`/content/topics/${tag.id}`).expect(404);
    await admin()
      .patch(`/content/topics/${tag.id}`, { name: 'Gone' })
      .expect(404);
  });

  it('makes an article only in a rubric', async () => {
    const tag = await topic('tag');
    const article = { kind: 'article', title: 'Peonies' };
    const post = (more: object) =>
      admin().post('/content/pages', { ...article, slug: unique(), ...more });
    expect((await post({}).expect(400)).body).toMatchObject({
      code: 'rubric_required',
    });
    expect((await post({ rubricId: tag.id }).expect(400)).body).toMatchObject({
      code: 'unknown_rubric',
    });
    await post({ rubricId: rubric.id, template: 'delivery' }).expect(400);
    await post({ kind: 'page', rubricId: rubric.id }).expect(400);
    const { body } = await post({ rubricId: rubric.id }).expect(201);
    expect(body).toMatchObject({
      kind: 'article',
      rubricId: rubric.id,
      links: { tagIds: [], taxonIds: [], products: [] },
    });
  });

  it('gives an address once in each kind, and storefront names only to articles', async () => {
    const article = await create();
    const page = (slug: string) =>
      admin().post('/content/pages', { slug, title: 'Page' });
    await page(article.slug).expect(201);
    await page(article.slug).expect(409);
    for (const reserved of ['blog', 'cart']) {
      expect((await page(reserved).expect(400)).body).toMatchObject({
        code: 'reserved_slug',
      });
    }
    const own = (await page(unique()).expect(201)).body as ContentPageDto;
    await patch(own, { slug: 'blog' }).expect(400);
    await patch(own, { rubricId: rubric.id }).expect(400);
    await patch(own, { tagIds: [] }).expect(400);
    await patch(article, { footerPosition: 1 }).expect(400);
    // Under `/blog/` nothing of the storefront is in the way.
    const cart = (await patch(article, { slug: 'cart' }).expect(200))
      .body as ContentPageDto;
    await patch(cart, { slug: article.slug }).expect(200);
  });

  it('publishes an article with a summary and a cover in every language', async () => {
    let page = await create();
    const coverId = await upload(page);
    page = (await save(page, content('Peonies', coverId)).expect(200))
      .body as ContentPageDto;
    const bare = { ...content('Півонії'), summary: null };
    page = (await save(page, bare, locale).expect(200)).body as ContentPageDto;
    const { body } = await publish(page).expect(409);
    expect(body).toMatchObject({
      code: 'page_not_ready',
      problems: [
        { locale, path: 'summary', problem: 'empty' },
        { locale, path: 'coverId', problem: 'empty' },
      ],
    });
    await visit(page).expect(404);

    page = (await save(page, content('Півонії', coverId), locale).expect(200))
      .body as ContentPageDto;
    await publish(page).expect(200);
    const seen = (await visit(page, locale).expect(200))
      .body as StorefrontArticleDto;
    expect(seen).toMatchObject({
      title: 'Півонії',
      summary: 'About Півонії',
      cover: { width: 8, height: 4 },
      locale,
      locales: [locale],
      rubric: { slug: rubric.slug, name: 'Any' },
      tags: [],
      taxonIds: [],
      products: [],
    });
    // The cover is a photo in use.
    await admin()
      .delete(`/content/pages/${page.id}/media/${coverId}`)
      .expect(409);
    // A photo of another article cannot be a cover.
    const other = await create();
    await save(other, content('Other', coverId)).expect(400);
  });

  it('shows an article nowhere until it is live, and nowhere after', async () => {
    const own = await topic('rubric', 'Own');
    const tag = await topic('tag', 'Own tag');
    const page = await finished('Quiet', own.id);
    await patch(page, { tagIds: [tag.id] }).expect(200);
    const seen = async () => {
      const { rubrics, tags } = await topics();
      return {
        listed: await titles({ rubric: own.slug }),
        rubric: rubrics.find(({ slug }) => slug === own.slug)?.articles,
        tag: tags.find(({ slug }) => slug === tag.slug)?.articles,
        address: (await visit(page)).status,
      };
    };
    const nowhere = {
      listed: [],
      rubric: undefined,
      tag: undefined,
      address: 404,
    };
    expect(await seen()).toEqual(nowhere);

    await publish(page, new Date(Date.now() + HOUR)).expect(200);
    expect(await seen()).toEqual(nowhere);

    await publish(page).expect(200);
    expect(await seen()).toEqual({
      listed: ['Quiet'],
      rubric: 1,
      tag: 1,
      address: 200,
    });
    const footer = await server().get('/storefront/footer').expect(200);
    expect((footer.body as StorefrontFooterDto).sections).toContain('blog');

    await admin().post(`/content/pages/${page.id}/unpublish`).expect(200);
    expect(await seen()).toEqual(nowhere);
  });

  it('keeps an article out of the pages, and a page out of the articles', async () => {
    const article = await createLive();
    await server().get(`/storefront/pages/${article.slug}`).expect(404);
    const pages = await server()
      .get('/storefront/pages')
      .query({ limit: 200 })
      .expect(200);
    expect(
      (pages.body as StorefrontContentPageListDto).items.map(
        ({ slug }) => slug,
      ),
    ).not.toContain(article.slug);
    const idsOf = async (kind: string) => {
      const { body } = await admin()
        .get(`/content/pages?kind=${kind}&limit=200`)
        .expect(200);
      return (body as ContentPagePageDto).items.map(({ id }) => id);
    };
    expect(await idsOf('article')).toContain(article.id);
    expect(await idsOf('page')).not.toContain(article.id);
    await admin().get('/content/pages?kind=blog').expect(400);
  });

  it('orders by the first time live, whatever is published later', async () => {
    const own = await topic('rubric', 'Order');
    const old = await createLive('Old', own.id);
    const recent = await createLive('Recent', own.id);
    await firstLiveAt(old, new Date(Date.now() - 2 * HOUR));
    await firstLiveAt(recent, new Date(Date.now() - HOUR));
    const coverId = old.media[0].id;
    const again = (await save(old, content('Old, corrected', coverId)))
      .body as ContentPageDto;
    await publish(again).expect(200);

    const { items } = await list({ rubric: own.slug });
    expect(items.map(({ title }) => title)).toEqual([
      'Recent',
      'Old, corrected',
    ]);
    expect(Date.parse(items[1].publishedAt)).toBeLessThan(
      Date.parse(items[1].updatedAt),
    );
    expect((await visit(old)).body).toMatchObject({
      publishedAt: items[1].publishedAt,
    });
  });

  it('gives every article once when read page by page, also those of one moment', async () => {
    const own = await topic('rubric', 'Pages');
    const at = new Date(Date.now() - HOUR);
    const names = ['A', 'B', 'C'];
    for (const name of names) {
      await firstLiveAt(await createLive(name, own.id), at);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: StorefrontArticlePageDto = await list({
        rubric: own.slug,
        limit: 1,
        ...(cursor && { cursor }),
      });
      seen.push(...page.items.map(({ title }) => title));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.toSorted()).toEqual(names);
    await server().get('/storefront/articles?cursor=abc').expect(400);
  });

  it('writes a list and its topics in the language of the visitor', async () => {
    const own = await topic('rubric', 'Care');
    await admin()
      .patch(`/content/topics/${own.id}`, {
        translations: { [locale]: { name: 'Догляд' } },
      })
      .expect(200);
    let page = await finished('Peonies', own.id);
    const coverId = page.media[0].id;
    page = (await save(page, content('Півонії', coverId), locale).expect(200))
      .body as ContentPageDto;
    await publish(page).expect(200);
    await createLive('Only default', own.id);

    const { items } = await list({ rubric: own.slug, locale });
    expect(items).toMatchObject([
      { title: 'Only default', locale: null, locales: [] },
      {
        title: 'Півонії',
        summary: 'About Півонії',
        locale,
        rubric: { name: 'Догляд' },
      },
    ]);
    expect(await titles({ rubric: own.slug })).toEqual([
      'Only default',
      'Peonies',
    ]);
    const { rubrics } = await topics(locale);
    expect(rubrics).toContainEqual({
      slug: own.slug,
      name: 'Догляд',
      articles: 2,
    });
  });

  it('links articles with categories and products both ways', async () => {
    const tree = await admin()
      .post('/taxonomies', { name: 'E2E', slug: unique() })
      .expect(201);
    const taxon = async (name: string, parentId?: string) => {
      const { body } = await admin()
        .post(`/taxonomies/${(tree.body as { id: string }).id}/taxons`, {
          name,
          slug: name.toLowerCase(),
          parentId,
        })
        .expect(201);
      return (body as { id: string }).id;
    };
    const flowers = await taxon('Flowers');
    const peonies = await taxon('Peonies', flowers);
    const product = async (status: 'active' | 'draft') => {
      const slug = unique();
      const { body } = await admin()
        .post('/products', {
          name: `Bouquet ${slug}`,
          slug,
          sku: slug.toUpperCase(),
          price: '10000',
          status,
        })
        .expect(201);
      return (body as { id: string }).id;
    };
    const [first, second, hidden] = [
      await product('active'),
      await product('active'),
      await product('draft'),
    ];
    const tag = await topic('tag', 'Spring');
    const article = await createLive('Linked');
    const { body } = await patch(article, {
      tagIds: [tag.id.toUpperCase()],
      taxonIds: [peonies],
      productIds: [second, hidden, first],
    }).expect(200);
    expect(body).toMatchObject({
      // Works at once: the draft did not change.
      changed: false,
      links: {
        tagIds: [tag.id],
        taxonIds: [peonies],
        products: [{ id: second }, { id: hidden }, { id: first }],
      },
    });

    const linked = (await visit(article).expect(200))
      .body as StorefrontArticleDto;
    expect(linked.tags).toEqual([{ slug: tag.slug, name: 'Spring' }]);
    expect(linked.taxonIds).toEqual([peonies]);
    // In the order of staff, without the one visitors cannot buy.
    expect(linked.products.map(({ id }) => id)).toEqual([second, first]);
    expect(await titles({ taxonId: peonies })).toEqual(['Linked']);
    expect(await titles({ taxonId: flowers })).toEqual([]);
    expect(await titles({ productId: first })).toEqual(['Linked']);
    expect(await titles({ tag: tag.slug })).toEqual(['Linked']);
    expect(await titles({ tag: tag.slug, rubric: 'nothing' })).toEqual([]);

    // What is gone from the catalog leaves the article by itself.
    await admin().delete(`/taxons/${peonies}`).expect(204);
    await admin().delete(`/products/${second}`).expect(204);
    const left = (await visit(article).expect(200))
      .body as StorefrontArticleDto;
    expect(left.taxonIds).toEqual([]);
    expect(left.products.map(({ id }) => id)).toEqual([first]);

    // A refused change changes nothing.
    for (const [change, code] of [
      [{ tagIds: [rubric.id] }, 'unknown_tag'],
      [{ taxonIds: [peonies] }, 'unknown_category'],
      [{ tagIds: [], productIds: [second] }, 'unknown_product'],
      [{ rubricId: tag.id }, 'unknown_rubric'],
    ] as const) {
      expect((await patch(article, change).expect(400)).body).toMatchObject({
        code,
      });
    }
    await patch(article, { tagIds: [tag.id, tag.id] }).expect(400);
    expect(await titles({ tag: tag.slug })).toEqual(['Linked']);

    // A deleted tag leaves its articles.
    await admin().delete(`/content/topics/${tag.id}`).expect(204);
    expect(
      ((await visit(article).expect(200)).body as StorefrontArticleDto).tags,
    ).toEqual([]);
  });

  it('never deletes a rubric with an article, also when one is moved into it at once', async () => {
    const used = await topic('rubric', 'Used');
    const draft = await create('Draft', used.id);
    expect(
      (await admin().delete(`/content/topics/${used.id}`).expect(409)).body,
    ).toMatchObject({ code: 'rubric_in_use' });
    await patch(draft, { rubricId: rubric.id }).expect(200);
    await admin().delete(`/content/topics/${used.id}`).expect(204);

    for (let round = 0; round < 5; round++) {
      const next = await topic('rubric', 'Next');
      const [moved, removed] = await Promise.all([
        patch(draft, { rubricId: next.id }),
        admin().delete(`/content/topics/${next.id}`),
      ]);
      expect([
        [200, 409],
        [400, 204],
      ]).toContainEqual([moved.status, removed.status]);
      await patch(draft, { rubricId: rubric.id }).expect(200);
    }
  });

  it('shows the summary and the cover in a preview', async () => {
    const page = await finished('Draft article');
    const { body } = await admin()
      .post(`/content/pages/${page.id}/preview`, { locale })
      .expect(201);
    const token = (body as ContentPreviewDto).url.split('/').at(-1)!;
    const seen = await server()
      .get('/storefront/preview')
      .set('X-Preview-Token', token)
      .expect(200);
    expect(seen.body as StorefrontContentPageDto).toMatchObject({
      title: 'Draft article',
      summary: 'About Draft article',
      cover: { width: 8 },
    });
  });
});
