// Uses the real PostgreSQL and Redis: run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type {
  ContentPageDto,
  ContentPagePageDto,
  StorefrontContentPageListDto,
  StorefrontFooterDto,
} from '../src/content/content.contract.js';
import {
  contentPages,
  contentRevisions,
  contentTopics,
} from '../src/content/content.schema.js';
import type {
  StorefrontNewsDto,
  StorefrontNewsPageDto,
} from '../src/content/news.contract.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';

const TAG = `e2enews${randomUUID().slice(0, 8)}`;
const HOUR = 60 * 60 * 1000;

const content = (title: string, summary: string | null = 'Short') => ({
  title,
  seoTitle: null,
  seoDescription: null,
  summary,
  coverId: null,
  blocks: [{ type: 'text', id: randomUUID(), title: null, body: 'Text' }],
});

describe('News (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let token: string;
  let userId: string;
  let locale: string;

  const server = () => request(app.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  const post = (url: string, body: object = {}) =>
    auth(server().post(url)).send(body);

  const create = async (slug = `${TAG}-${randomUUID().slice(0, 8)}`) => {
    const { body } = await post('/content/pages', {
      kind: 'news',
      slug,
      title: 'News',
    }).expect(201);
    return body as ContentPageDto;
  };
  const save = async (
    page: ContentPageDto,
    next: object,
    language?: string,
  ) => {
    const { body } = await auth(
      server().put(
        `/content/pages/${page.id}/draft${language ? `/${language}` : ''}`,
      ),
    )
      .send({ version: page.draftVersion, content: next })
      .expect(200);
    return body as ContentPageDto;
  };
  const publish = (page: ContentPageDto, publishAt?: Date) =>
    post(`/content/pages/${page.id}/publish`, {
      version: page.draftVersion,
      publishAt: publishAt?.toISOString(),
    });
  /** Live news whose first revision opened `hoursAgo`. */
  const createLive = async (title: string, hoursAgo = 0) => {
    const page = await save(await create(), content(title));
    await publish(page).expect(200);
    if (hoursAgo) {
      await db
        .update(contentRevisions)
        .set({ publishAt: new Date(Date.now() - hoursAgo * HOUR) })
        .where(eq(contentRevisions.pageId, page.id));
    }
    return page;
  };
  const visit = (page: { slug: string }, query = '') =>
    server().get(`/storefront/news/${page.slug}${query}`);
  const list = async (query: Record<string, string | number> = {}) =>
    (await server().get('/storefront/news').query(query).expect(200))
      .body as StorefrontNewsPageDto;
  /** Titles of the news of this test, in the order of the list. */
  const titles = async (query?: Record<string, string | number>) =>
    (await list({ limit: 200, ...query })).items
      .filter(({ slug }) => slug.startsWith(TAG))
      .map(({ title }) => title);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    await app.init();
    db = app.get<Database>(DATABASE);
    locale = app.get(ContentLocales, { strict: false }).locales.at(-1)!;
    const user = await app.get(UsersService).create({
      email: `${TAG}@example.com`,
      name: TAG,
      role: 'admin',
      password: randomUUID(),
    });
    userId = user.id;
    ({ token } = await app.get(SessionStore).create(userId));
  });

  afterEach(async () => {
    await db.delete(contentPages).where(like(contentPages.slug, `${TAG}%`));
  });

  afterAll(async () => {
    await db.delete(contentTopics).where(like(contentTopics.slug, `${TAG}%`));
    await app.get(SessionStore).revokeAll(userId);
    await db.delete(users).where(inArray(users.id, [userId]));
    await app.close();
  });

  it('needs a summary in every language, and no cover', async () => {
    let page = await save(await create(), content('Hours', null));
    page = await save(page, content('Hours'), locale);
    const refused = await publish(page).expect(409);
    expect(refused.body).toMatchObject({
      code: 'page_not_ready',
      problems: [{ locale: null, path: 'summary', problem: 'empty' }],
    });
    page = await save(page, content('Hours'));
    await publish(page).expect(200);
    const { body } = await visit(page).expect(200);
    expect(body as StorefrontNewsDto).toMatchObject({
      title: 'Hours',
      summary: 'Short',
      cover: null,
    });
  });

  it('shows visitors only what is live', async () => {
    const draft = await save(await create(), content('Draft'));
    const waiting = await save(await create(), content('Waiting'));
    await publish(waiting, new Date(Date.now() + HOUR)).expect(200);
    const live = await createLive('Live');
    expect(await titles()).toEqual(['Live']);
    await visit(draft).expect(404);
    await visit(waiting).expect(404);
    await visit(live).expect(200);
    await post(`/content/pages/${live.id}/unpublish`).expect(200);
    await visit(live).expect(404);
    expect(await titles()).toEqual([]);
  });

  it('orders by the first time live and pages through all of it', async () => {
    const old = await createLive('Old', 3);
    await createLive('Middle', 2);
    await createLive('New', 1);
    await publish(await save(old, content('Old, corrected'))).expect(200);
    expect(await titles()).toEqual(['New', 'Middle', 'Old, corrected']);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ limit: 1, ...(cursor && { cursor }) });
      expect(page.items.length).toBeLessThanOrEqual(1);
      seen.push(...page.items.map(({ slug, title }) => slug && title));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen.filter((title) => /^(New|Middle|Old)/.test(title))).toEqual([
      'New',
      'Middle',
      'Old, corrected',
    ]);
    await server().get('/storefront/news?cursor=abc').expect(400);
  });

  it('gives the day of the first edition in the list and on the page', async () => {
    const page = await createLive('Day', 48);
    await publish(await save(page, content('Day two'))).expect(200);
    const card = (await list({ limit: 200 })).items.find(
      ({ slug }) => slug === page.slug,
    )!;
    const { body } = await visit(page).expect(200);
    const { publishedAt, updatedAt } = body as StorefrontNewsDto;
    expect(card.publishedAt).toBe(publishedAt);
    expect(Date.parse(updatedAt) - Date.parse(publishedAt)).toBeGreaterThan(
      47 * HOUR,
    );
  });

  it('answers in the language of the visitor, or in the default one', async () => {
    let page = await save(await create(), content('Base'));
    page = await save(page, content('Own'), locale);
    await publish(page).expect(200);
    await createLive('Only base');
    expect((await titles({ locale })).sort()).toEqual(['Only base', 'Own']);
    const { body } = await visit(page, `?locale=${locale}`).expect(200);
    expect(body).toMatchObject({ title: 'Own', locale, locales: [locale] });
    expect((await visit(page).expect(200)).body).toMatchObject({
      title: 'Base',
      locale: null,
    });
  });

  it('is a kind of its own', async () => {
    const news = await createLive('Kind');
    const idsOf = async (kind: string) => {
      const { body } = await auth(
        server().get(`/content/pages?kind=${kind}&limit=200`),
      ).expect(200);
      return (body as ContentPagePageDto).items.map(({ id }) => id);
    };
    expect(await idsOf('news')).toContain(news.id);
    expect(await idsOf('page')).not.toContain(news.id);
    expect(await idsOf('article')).not.toContain(news.id);

    // Neither a page nor an article for visitors.
    await server().get(`/storefront/pages/${news.slug}`).expect(404);
    await server().get(`/storefront/articles/${news.slug}`).expect(404);
    const pages = await server().get('/storefront/pages?limit=200').expect(200);
    expect(
      (pages.body as StorefrontContentPageListDto).items.map(
        ({ slug }) => slug,
      ),
    ).not.toContain(news.slug);
    const footer = await server().get('/storefront/footer').expect(200);
    expect((footer.body as StorefrontFooterDto).sections).toContain('news');

    // One address in each kind.
    await post('/content/pages', { slug: news.slug, title: 'Page' }).expect(
      201,
    );
    await post('/content/pages', {
      kind: 'news',
      slug: news.slug,
      title: 'Again',
    }).expect(409);
    // The list of news has this address.
    await post('/content/pages', { slug: 'news', title: 'News' }).expect(400);
  });

  it('has no rubric, links, template or place in the footer', async () => {
    const topic = await post('/content/topics', {
      kind: 'rubric',
      slug: `${TAG}-rubric`,
      name: 'Rubric',
    }).expect(201);
    const rubricId = (topic.body as { id: string }).id;
    const input = { kind: 'news', slug: `${TAG}-x`, title: 'X' };
    for (const extra of [{ rubricId }, { template: 'delivery' }]) {
      const { body } = await post('/content/pages', {
        ...input,
        ...extra,
      }).expect(400);
      expect(body).toMatchObject({ code: 'wrong_kind' });
    }
    const { id } = await create();
    for (const change of [
      { rubricId },
      { tagIds: [] },
      { footerPosition: 1 },
    ]) {
      const { body } = await auth(server().patch(`/content/pages/${id}`))
        .send(change)
        .expect(400);
      expect(body).toMatchObject({ code: 'wrong_kind' });
    }
  });
});
