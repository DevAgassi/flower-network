// Uses the real PostgreSQL, Redis and S3 service (RustFS): run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, like } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { taxonomies, taxons } from '../src/catalog/catalog.schema.js';
import type {
  ContentPageDto,
  ContentPreviewDto,
  StorefrontContentPageDto,
  StorefrontContentPageListDto,
  StorefrontFooterDto,
} from '../src/content/content.contract.js';
import type { ContentBlock } from '../src/content/content-blocks.js';
import {
  contentMedia,
  contentPages,
  contentRevisions,
} from '../src/content/content.schema.js';
import {
  PREVIEW_TTL_SECONDS,
  previewKey,
} from '../src/content/page-previews.service.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { REDIS } from '../src/redis/redis.module.js';

/** Every address made here starts with the run's tag: easy cleanup. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;
const HOUR = 60 * 60 * 1000;

const text = (body: string): ContentBlock => ({
  type: 'text',
  id: randomUUID(),
  title: null,
  body,
});
const photo = (mediaId: string | null): ContentBlock => ({
  type: 'photo',
  id: randomUUID(),
  mediaId,
  alt: 'Roses',
  caption: null,
});
const content = (title: string, blocks: ContentBlock[] = [text(title)]) => ({
  title,
  seoTitle: null,
  seoDescription: null,
  blocks,
});

describe('Content pages (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  /** A language of LOCALES to write a version for. */
  let locale: string;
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

  const create = async (title = 'Delivery'): Promise<ContentPageDto> => {
    const { body } = await admin()
      .post('/content/pages', { slug: unique(), title })
      .expect(201);
    return body as ContentPageDto;
  };
  const save = (
    page: ContentPageDto,
    next: object,
    language?: string,
  ): request.Test =>
    admin().put(
      `/content/pages/${page.id}/draft${language ? `/${language}` : ''}`,
      { version: page.draftVersion, content: next },
    );
  const publish = (page: ContentPageDto, publishAt?: Date): request.Test =>
    admin().post(`/content/pages/${page.id}/publish`, {
      version: page.draftVersion,
      publishAt: publishAt?.toISOString(),
    });
  /** A page with one text, live. */
  const createLive = async (title = 'Delivery'): Promise<ContentPageDto> => {
    const saved = await save(await create(title), content(title)).expect(200);
    const { body } = await publish(saved.body as ContentPageDto).expect(200);
    return body as ContentPageDto;
  };
  const visit = (page: { slug: string }, language?: string): request.Test =>
    server()
      .get(`/storefront/pages/${page.slug}`)
      .query(language ? { locale: language } : {});
  const titleSeen = async (page: { slug: string }): Promise<string> => {
    const { body } = await visit(page).expect(200);
    return (body as StorefrontContentPageDto).title;
  };
  /** Moves the waiting revision into the past: its time has come. */
  const letTimeCome = async (page: ContentPageDto) => {
    await db
      .update(contentRevisions)
      .set({ publishAt: new Date(Date.now() - 1000) })
      .where(
        and(
          eq(contentRevisions.pageId, page.id),
          eq(contentRevisions.number, page.scheduled!.number),
        ),
      );
  };
  const upload = async (page: ContentPageDto) => {
    const file = await sharp({
      create: { width: 8, height: 4, channels: 3, background: '#c8143c' },
    })
      .png()
      .toBuffer();
    const { body } = await server()
      .post(`/content/pages/${page.id}/media`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .attach('file', file, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    return body as { id: string; url: string; width: number; height: number };
  };
  /** Delivers outbox messages until the public address of a photo answers nothing. */
  const waitUntilGone = async (url: string) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if ((await fetch(url)).status !== 200) return;
      await app.get(OutboxRelay).runOnce();
      await new Promise((r) => setTimeout(r, 150));
    }
    expect((await fetch(url)).status).not.toBe(200);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    locale = app.get(ContentLocales, { strict: false }).locales.at(-1)!;
    for (const role of ['owner', 'admin', 'florist'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-content-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
  });

  afterAll(async () => {
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    // Revisions and photo rows go with their page.
    await db.delete(contentPages).where(like(contentPages.slug, `${TAG}%`));
    const trees = db
      .select({ id: taxonomies.id })
      .from(taxonomies)
      .where(like(taxonomies.slug, `${TAG}%`));
    await db.delete(taxons).where(inArray(taxons.taxonomyId, trees));
    await db.delete(taxonomies).where(like(taxonomies.slug, `${TAG}%`));
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  });

  it('lets the owner and an admin in, and nobody else', async () => {
    const page = await create();
    await as('owner').get(`/content/pages/${page.id}`).expect(200);
    await as('florist').get('/content/pages').expect(403);
    await as('florist').get(`/content/pages/${page.id}`).expect(403);
    await as('florist')
      .post(`/content/pages/${page.id}/publish`, { version: 1 })
      .expect(403);
    await server().get('/content/pages').expect(401);
  });

  it('shows a page to visitors from its publishing until it is taken down', async () => {
    const page = await create();
    expect(page).toMatchObject({
      status: 'draft',
      live: null,
      scheduled: null,
      changed: true,
      slugLocked: false,
    });
    await visit(page).expect(404);

    const saved = await save(page, content('Delivery', [text('**24/7**')]));
    await visit(page).expect(404);

    const published = await publish(saved.body as ContentPageDto).expect(200);
    expect(published.body).toMatchObject({
      status: 'published',
      live: { number: 1 },
      changed: false,
      slugLocked: true,
    });
    const { body } = await visit(page).expect(200);
    expect(body).toMatchObject({
      slug: page.slug,
      title: 'Delivery',
      blocks: [{ type: 'text', body: '**24/7**' }],
      locale: null,
      locales: [],
    });

    const down = await admin()
      .post(`/content/pages/${page.id}/unpublish`)
      .expect(200);
    expect(down.body).toMatchObject({ status: 'draft', live: null });
    await visit(page).expect(404);
    // The draft is still there and can be published again.
    await publish(down.body as ContentPageDto).expect(200);
    await visit(page).expect(200);
  });

  it('keeps a change of the draft from visitors until it is published', async () => {
    const page = await createLive('First');
    const { body } = await save(page, content('Second')).expect(200);
    const changed = body as ContentPageDto;
    expect(changed).toMatchObject({ status: 'published', changed: true });
    expect(await titleSeen(page)).toBe('First');
    await publish(changed).expect(200);
    expect(await titleSeen(page)).toBe('Second');
  });

  it('opens a scheduled page at its time, without a job', async () => {
    const saved = await save(await create(), content('Soon'));
    const page = saved.body as ContentPageDto;
    const { body } = await publish(page, new Date(Date.now() + HOUR)).expect(
      200,
    );
    const scheduled = body as ContentPageDto;
    expect(scheduled).toMatchObject({
      status: 'scheduled',
      live: null,
      scheduled: { number: 1 },
      slugLocked: false,
    });
    await visit(page).expect(404);
    await letTimeCome(scheduled);
    expect(await titleSeen(page)).toBe('Soon');
    const now = await admin().get(`/content/pages/${page.id}`).expect(200);
    expect(now.body).toMatchObject({ status: 'published', slugLocked: true });
  });

  it('shows the old revision while a newer one waits, and can cancel it', async () => {
    const page = await createLive('Now');
    const saved = await save(page, content('Later')).expect(200);
    const { body } = await publish(
      saved.body as ContentPageDto,
      new Date(Date.now() + HOUR),
    ).expect(200);
    const waiting = body as ContentPageDto;
    expect(waiting).toMatchObject({
      status: 'published',
      live: { number: 1 },
      scheduled: { number: 2 },
    });
    expect(await titleSeen(page)).toBe('Now');
    const cancelled = await admin()
      .delete(`/content/pages/${page.id}/schedule`)
      .expect(200);
    expect(cancelled.body).toMatchObject({
      live: { number: 1 },
      scheduled: null,
    });
    await letTimeCome(waiting);
    expect(await titleSeen(page)).toBe('Now');
  });

  it('withdraws a waiting revision when a newer draft is published', async () => {
    const first = (await save(await create(), content('Old plan')))
      .body as ContentPageDto;
    const { body } = await publish(first, new Date(Date.now() + HOUR)).expect(
      200,
    );
    const waiting = body as ContentPageDto;
    const second = (await save(waiting, content('New'))).body as ContentPageDto;
    const live = await publish(second).expect(200);
    expect(live.body).toMatchObject({ live: { number: 2 }, scheduled: null });
    await letTimeCome(waiting);
    expect(await titleSeen(first)).toBe('New');
  });

  it('refuses a time in the past or too far away', async () => {
    const page = (await save(await create(), content('X')))
      .body as ContentPageDto;
    for (const wait of [-HOUR, 400 * 24 * HOUR]) {
      const { body } = await publish(page, new Date(Date.now() + wait)).expect(
        400,
      );
      expect(body).toMatchObject({ code: 'invalid_publish_at' });
    }
  });

  it('saves one of two changes made at once and refuses the other', async () => {
    const page = await create();
    const answers = await Promise.all([
      save(page, content('A')),
      save(page, content('B')),
    ]);
    const statuses = answers.map((r) => r.status);
    expect(statuses).toContain(200);
    expect(statuses).toContain(409);
    expect(answers.find((r) => r.status === 409)!.body).toMatchObject({
      code: 'draft_changed',
    });
    await publish(page).expect(409);
  });

  it('makes one revision of one draft, however often it is published', async () => {
    const page = (await save(await create(), content('Once')))
      .body as ContentPageDto;
    const answers = await Promise.all([1, 2, 3].map(() => publish(page)));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    const rows = await db
      .select()
      .from(contentRevisions)
      .where(eq(contentRevisions.pageId, page.id));
    expect(rows).toHaveLength(1);
  });

  it('names what is unfinished, in every language, and publishes nothing', async () => {
    const page = await create();
    const base = (await save(page, content('Delivery', [photo(null)])))
      .body as ContentPageDto;
    const empty = text('');
    const both = (await save(base, content('', [empty]), locale).expect(200))
      .body as ContentPageDto;
    const { body } = await publish(both).expect(409);
    expect(body).toMatchObject({ code: 'page_not_ready' });
    expect((body as { problems: unknown }).problems).toEqual([
      expect.objectContaining({ locale: null, path: 'blocks.0.mediaId' }),
      expect.objectContaining({ locale, path: 'title', blockId: null }),
      expect.objectContaining({
        locale,
        path: 'blocks.0.body',
        blockId: empty.id,
        problem: 'empty',
      }),
    ]);
    await visit(page).expect(404);
  });

  it('refuses to publish products of a deleted category', async () => {
    const tree = await admin()
      .post('/taxonomies', { name: 'E2E', slug: unique() })
      .expect(201);
    const taxon = await admin()
      .post(`/taxonomies/${(tree.body as { id: string }).id}/taxons`, {
        name: 'Roses',
        slug: 'roses',
      })
      .expect(201);
    const taxonId = (taxon.body as { id: string }).id;
    const row: ContentBlock = {
      type: 'products',
      id: randomUUID(),
      title: 'Roses',
      taxonId,
    };
    const page = (await save(await create(), content('Roses', [row])))
      .body as ContentPageDto;
    await publish(page).expect(200);
    await admin().delete(`/taxons/${taxonId}`).expect(204);
    // What is live stays; a new revision would show an empty row.
    await visit(page).expect(200);
    const again = (await save(page, content('Roses 2', [row])))
      .body as ContentPageDto;
    const { body } = await publish(again).expect(409);
    expect(body).toMatchObject({
      problems: [{ path: 'blocks.0.taxonId', problem: 'unknown_category' }],
    });
  });

  it('shows a language its own version, and the default one to the others', async () => {
    const base = (await save(await create(), content('Default')))
      .body as ContentPageDto;
    const both = (
      await save(base, content('Own'), locale.toUpperCase()).expect(200)
    ).body as ContentPageDto;
    expect(Object.keys(both.draft.translations)).toEqual([locale]);
    await publish(both).expect(200);

    const own = await visit(base, locale).expect(200);
    expect(own.body).toMatchObject({ title: 'Own', locale, locales: [locale] });
    const other = await visit(base, 'xx').expect(200);
    expect(other.body).toMatchObject({ title: 'Default', locale: null });

    const without = await admin()
      .delete(`/content/pages/${base.id}/draft/${locale}`)
      .query({ version: both.draftVersion })
      .expect(200);
    await publish(without.body as ContentPageDto).expect(200);
    const fallback = await visit(base, locale).expect(200);
    expect(fallback.body).toMatchObject({
      title: 'Default',
      locale: null,
      locales: [],
    });
  });

  it('refuses a language that is not deployed or not there', async () => {
    const page = await create();
    const { body } = await save(page, content('X'), 'xx').expect(400);
    expect(body).toMatchObject({ code: 'unsupported_locale' });
    await admin()
      .delete(`/content/pages/${page.id}/draft/${locale}?version=1`)
      .expect(404);
  });

  it('lets an address change until the page has been live', async () => {
    const page = await create();
    const other = await create();
    const url = `/content/pages/${page.id}`;
    const taken = await admin().patch(url, { slug: other.slug }).expect(409);
    expect(taken.body).toMatchObject({ code: 'slug_taken' });
    await admin()
      .post('/content/pages', { slug: other.slug, title: 'X' })
      .expect(409);
    await admin().patch(url, { slug: 'cart' }).expect(400);

    // A schedule that was cancelled in time never opened the address.
    const saved = (await save(page, content('X'))).body as ContentPageDto;
    await publish(saved, new Date(Date.now() + HOUR)).expect(200);
    await admin().delete(`${url}/schedule`).expect(200);
    const slug = unique();
    const moved = await admin().patch(url, { slug }).expect(200);
    expect(moved.body).toMatchObject({ slug, slugLocked: false });

    await publish(saved).expect(200);
    await admin().post(`${url}/unpublish`).expect(200);
    const locked = await admin().patch(url, { slug: unique() }).expect(409);
    expect(locked.body).toMatchObject({ code: 'slug_locked' });
    await admin().patch(url, { slug }).expect(200);
  });

  it('starts a page from a template and publishes it once the examples are checked', async () => {
    const { body } = await admin()
      .post('/content/pages', {
        slug: unique(),
        title: 'Our delivery',
        template: 'delivery',
      })
      .expect(201);
    const page = body as ContentPageDto;
    expect(page.draft.base.title).toBe('Our delivery');
    const { problems } = (await publish(page).expect(409)).body as {
      problems: { problem: string }[];
    };
    expect(problems[0]).toMatchObject({ problem: 'placeholder' });

    // What a person does: every example is read and its brackets removed.
    const checked = (version: object): object =>
      JSON.parse(JSON.stringify(version), (_key, value: unknown) =>
        typeof value === 'string' ? value.replace(/\[\[|\]\]/g, '') : value,
      ) as object;
    let current = page;
    const { base, translations } = page.draft;
    for (const [language, version] of [
      [undefined, base] as const,
      ...Object.entries(translations),
    ]) {
      current = (await save(current, checked(version), language).expect(200))
        .body as ContentPageDto;
    }
    await publish(current).expect(200);
    const seen = (await visit(page).expect(200))
      .body as StorefrontContentPageDto;
    expect(seen.blocks.map(({ type }) => type)).toContain('delivery');

    await admin()
      .post('/content/pages', { slug: unique(), title: 'X', template: 'about' })
      .expect(400);
  });

  it('links live pages in the footer, in the order staff gave them', async () => {
    const footer = async (language?: string) => {
      const { body } = await server()
        .get('/storefront/footer')
        .query(language ? { locale: language } : {})
        .expect(200);
      return (body as StorefrontFooterDto).items.filter(({ slug }) =>
        slug.startsWith(TAG),
      );
    };
    const place = (page: ContentPageDto, footerPosition: number | null) =>
      admin().patch(`/content/pages/${page.id}`, { footerPosition });

    const second = await createLive('Second');
    const translated = (
      await save(second, content('Translated'), locale).expect(200)
    ).body as ContentPageDto;
    await publish(translated).expect(200);
    const first = await createLive('First');
    const draft = await create('Draft');
    const placed = await place(second, 2).expect(200);
    expect(placed.body).toMatchObject({ footerPosition: 2, changed: false });
    await place(first, 1).expect(200);
    await place(draft, 1).expect(200);

    expect(await footer()).toEqual([
      { slug: first.slug, title: 'First', locale: null },
      { slug: second.slug, title: 'Second', locale: null },
    ]);
    expect((await footer(locale))[1]).toEqual({
      slug: second.slug,
      title: 'Translated',
      locale,
    });

    // The name is that of the version visitors see, not of the draft.
    await save(first, content('Changed')).expect(200);
    await admin().post(`/content/pages/${second.id}/unpublish`).expect(200);
    expect((await footer()).map(({ title }) => title)).toEqual(['First']);
    await place(first, null).expect(200);
    expect(await footer()).toEqual([]);

    await place(first, 0).expect(400);
    await admin().patch(`/content/pages/${first.id}`, {}).expect(400);
  });

  it('shows only photos of the page and keeps the ones in use', async () => {
    const page = await create();
    const used = await upload(page);
    const spare = await upload(page);
    const foreign = await upload(await create());
    const refused = await save(page, content('X', [photo(foreign.id)])).expect(
      400,
    );
    expect(refused.body).toMatchObject({ code: 'unknown_media' });

    const saved = (await save(page, content('X', [photo(used.id)])))
      .body as ContentPageDto;
    expect(saved.media.map((m) => m.id)).toEqual([used.id, spare.id]);
    const live = (await publish(saved).expect(200)).body as ContentPageDto;
    const { body } = await visit(page).expect(200);
    const { url, width, height } = used;
    expect((body as StorefrontContentPageDto).blocks[0]).toMatchObject({
      type: 'photo',
      photo: { url, width, height },
      alt: 'Roses',
    });

    // Out of the draft, but still in the revision visitors see.
    await save(live, content('X')).expect(200);
    const media = `/content/pages/${page.id}/media`;
    const inUse = await admin().delete(`${media}/${used.id}`).expect(409);
    expect(inUse.body).toMatchObject({ code: 'media_in_use' });
    await admin().delete(`${media}/${foreign.id}`).expect(404);
    await admin().delete(`${media}/${spare.id}`).expect(204);
    await waitUntilGone(spare.url);
    expect((await fetch(used.url)).status).toBe(200);
  });

  it('deletes only a page visitors cannot open, with its photos', async () => {
    const page = await createLive();
    const { url } = await upload(page);
    const refused = await admin()
      .delete(`/content/pages/${page.id}`)
      .expect(409);
    expect(refused.body).toMatchObject({ code: 'page_is_public' });
    await admin().post(`/content/pages/${page.id}/unpublish`).expect(200);
    await admin().delete(`/content/pages/${page.id}`).expect(204);
    await admin().get(`/content/pages/${page.id}`).expect(404);
    const rows = await db
      .select()
      .from(contentMedia)
      .where(eq(contentMedia.pageId, page.id));
    expect(rows).toEqual([]);
    await waitUntilGone(url);
  });

  it('lists live pages for the sitemap and all pages for staff', async () => {
    const live = await createLive('Live');
    const draft = await create('Draft');
    const waiting = (await save(await create(), content('Waiting')))
      .body as ContentPageDto;
    await publish(waiting, new Date(Date.now() + HOUR)).expect(200);

    const slugs: string[] = [];
    let cursor: string | null = null;
    do {
      const { body } = await server()
        .get('/storefront/pages')
        .query({ limit: 2, ...(cursor && { cursor }) })
        .expect(200);
      const page = body as StorefrontContentPageListDto;
      slugs.push(...page.items.map((item) => item.slug));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).toContain(live.slug);
    expect(slugs).not.toContain(draft.slug);
    expect(slugs).not.toContain(waiting.slug);

    const all = await admin().get('/content/pages?limit=200').expect(200);
    const { items } = all.body as { items: { slug: string; status: string }[] };
    expect(
      [live, draft, waiting].map(
        ({ slug }) => items.find((item) => item.slug === slug)?.status,
      ),
    ).toEqual(['published', 'draft', 'scheduled']);
  });

  it('shows a draft to whoever has its preview link, and to nobody else', async () => {
    const page = await create('Secret');
    const link = async () => {
      const { body } = await admin()
        .post(`/content/pages/${page.id}/preview`, { locale })
        .expect(201);
      return body as ContentPreviewDto;
    };
    const { url, expiresAt } = await link();
    const token = url.split('/').at(-1)!;
    expect(new URL(url).pathname).toBe(`/${locale}/preview/${token}`);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 23 * HOUR,
    );
    const open = (secret: string, language?: string) =>
      server()
        .get('/storefront/preview')
        .set('X-Preview-Token', secret)
        .query(language ? { locale: language } : {});

    const first = await open(token).expect(200);
    expect(first.body).toMatchObject({ title: 'Secret', blocks: [] });
    expect(first.headers['cache-control']).toBe('no-store');
    await visit(page).expect(404);

    // The link follows the draft and has its languages.
    const saved = (await save(page, content('Changed'))).body as ContentPageDto;
    await save(saved, content('Translated'), locale).expect(200);
    expect((await open(token)).body).toMatchObject({ title: 'Changed' });
    expect((await open(token, locale)).body).toMatchObject({
      title: 'Translated',
      locale,
    });

    // Only the digest of the token is kept, with an end.
    const redis = app.get<Redis>(REDIS);
    expect(await redis.exists(`content-preview:${token}`)).toBe(0);
    const ttl = await redis.ttl(previewKey(token));
    expect(ttl).toBeGreaterThan(23 * 3600);
    expect(ttl).toBeLessThanOrEqual(PREVIEW_TTL_SECONDS);

    await open('x'.repeat(43)).expect(404);
    await open('short').expect(400);
    await server().get('/storefront/preview').expect(400);
    await as('florist')
      .post(`/content/pages/${page.id}/preview`, { locale })
      .expect(403);
    const refused = await admin()
      .post(`/content/pages/${page.id}/preview`, { locale: 'xx' })
      .expect(400);
    expect(refused.body).toMatchObject({ code: 'unsupported_locale' });
    await admin()
      .post(`/content/pages/${randomUUID()}/preview`, { locale })
      .expect(404);

    await admin().delete(`/content/pages/${page.id}`).expect(204);
    await open(token).expect(404);
    await redis.del(previewKey(token));
  });

  it('takes a page as long as the limit says', async () => {
    const page = await create();
    const long = 'ї'.repeat(28_000);
    await save(page, content('Long', [text(long)])).expect(200);
    // Over the limit in bytes, though every text fits its own.
    const rest = 'ї'.repeat(18_000);
    await save(page, content('Long', [text(long), text(rest)])).expect(400);
  });
});
