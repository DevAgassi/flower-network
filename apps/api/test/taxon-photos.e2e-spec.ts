// Uses the real PostgreSQL and the real S3 service (RustFS): run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { inArray, like } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  taxonomies,
  taxonPhotos,
  taxons,
} from '../src/catalog/catalog.schema.js';
import {
  TAXON_PHOTO_DELETED_TOPIC,
  TaxonPhotoService,
} from '../src/catalog/taxon-photo.service.js';
import { AppConfigService } from '../src/config/app-config.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { ObjectStorage } from '../src/storage/object-storage.js';

/** Every slug made here starts with the run's tag: easy cleanup. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Taxon {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  photo: { url: string; width: number; height: number } | null;
  translations: Record<
    string,
    { name: string | null; description: string | null }
  >;
}

describe('Catalog: photo and text of a taxon (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let s3: S3Client;
  let bucket: string;
  let taxonomyId: string;
  let en: string;
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;
  const taxonIds: string[] = [];
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const server = () => request(app.getHttpServer());
  const as = (role: StaffRole) => {
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${tokens[role]}`);
    return {
      post: (url: string, body: object) => auth(server().post(url)).send(body),
      patch: (url: string, body: object) =>
        auth(server().patch(url)).send(body),
      delete: (url: string) => auth(server().delete(url)),
      setPhoto: (taxonId: string, file: Buffer) =>
        auth(server().put(`/taxons/${taxonId}/photo`)).attach('file', file, {
          filename: 'photo.png',
          contentType: 'image/png',
        }),
    };
  };

  const image = (width = 8, height = 8) =>
    sharp({
      create: { width, height, channels: 3, background: '#c8143c' },
    })
      .png()
      .toBuffer();

  const newTaxon = async (body: object = {}): Promise<Taxon> => {
    const slug = unique();
    const response = await as('admin')
      .post(`/taxonomies/${taxonomyId}/taxons`, { name: slug, slug, ...body })
      .expect(201);
    const taxon = response.body as Taxon;
    taxonIds.push(taxon.id);
    return taxon;
  };
  const withPhoto = async (body: object = {}): Promise<Taxon> => {
    const taxon = await newTaxon(body);
    const response = await as('admin')
      .setPhoto(taxon.id, await image())
      .expect(200);
    return response.body as Taxon;
  };
  const listKeys = async (taxonId: string): Promise<string[]> => {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `media/taxons/${taxonId}/`,
      }),
    );
    return (page.Contents ?? []).flatMap((o) => (o.Key ? [o.Key] : []));
  };
  /** Delivers outbox messages until the taxons have `count` objects together. */
  const waitForObjects = async (ids: string[], count: number) => {
    const total = async () =>
      (await Promise.all(ids.map(listKeys))).flat().length;
    for (let attempt = 0; attempt < 40; attempt++) {
      if ((await total()) === count) return;
      await app.get(OutboxRelay).runOnce();
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(await total()).toBe(count);
  };
  const storefrontTaxon = async (
    id: string,
    locale?: string,
  ): Promise<Taxon | undefined> => {
    const { body } = await server()
      .get('/storefront/taxonomies')
      .query(locale ? { locale } : {})
      .expect(200);
    return (body as { items: { taxons: Taxon[] }[] }).items
      .flatMap((t) => t.taxons)
      .find((t) => t.id === id);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const config = app.get(AppConfigService);
    en = config
      .get('LOCALES', { infer: true })
      .find((l) => l !== 'uk') as string;
    bucket = config.get('S3_BUCKET', { infer: true });
    s3 = new S3Client({
      endpoint: config.get('S3_ENDPOINT', { infer: true }),
      region: config.get('S3_REGION', { infer: true }),
      forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY', { infer: true }),
        secretAccessKey: config.get('S3_SECRET_KEY', { infer: true }),
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });

    for (const role of ['admin', 'florist'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-taxon-photo-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
    const slug = unique();
    const { body } = await as('admin')
      .post('/taxonomies', { name: slug, slug })
      .expect(201);
    taxonomyId = (body as { id: string }).id;
  });

  afterAll(async () => {
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    await db.delete(users).where(inArray(users.id, userIds));
    const keys = (await Promise.all(taxonIds.map(listKeys))).flat();
    if (keys.length) await app.get(ObjectStorage).deleteMany(keys);
    // Children first: parent_id references taxons. Photos go by the cascade.
    for (const id of taxonIds.toReversed()) {
      await db.delete(taxons).where(inArray(taxons.id, [id]));
    }
    await db.delete(taxonomies).where(like(taxonomies.slug, `${TAG}%`));
    s3.destroy();
    await app.close();
  });

  describe('photo', () => {
    it('stores a WebP of at most 1200 px and shows it to staff and customers', async () => {
      const taxon = await newTaxon();
      expect(taxon.photo).toBeNull();

      const { body } = await as('admin')
        .setPhoto(taxon.id, await image(2400, 1600))
        .expect(200);

      const { photo } = body as Taxon;
      expect(photo).toMatchObject({ width: 1200, height: 800 });
      const served = await fetch(photo!.url);
      expect(served.status).toBe(200);
      expect(served.headers.get('content-type')).toBe('image/webp');
      expect((await storefrontTaxon(taxon.id))?.photo).toEqual(photo);
    });

    it('puts a new photo under a new address and removes the former object', async () => {
      const taxon = await withPhoto();

      const { body } = await as('admin')
        .setPhoto(taxon.id, await image(16, 16))
        .expect(200);

      const { photo } = body as Taxon;
      expect(photo?.url).not.toBe(taxon.photo?.url);
      await waitForObjects([taxon.id], 1);
      expect((await fetch(photo!.url)).status).toBe(200);
    });

    it('keeps one photo and one object after parallel uploads', async () => {
      const taxon = await newTaxon();
      const files = await Promise.all([8, 9, 10, 11].map((n) => image(n, n)));

      const responses = await Promise.all(
        files.map((file) => as('admin').setPhoto(taxon.id, file)),
      );

      expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      await waitForObjects([taxon.id], 1);
      const shown = await storefrontTaxon(taxon.id);
      expect((await fetch(shown!.photo!.url)).status).toBe(200);
    });

    it('deletes the photo with its object, and answers 404 when there is none', async () => {
      const taxon = await withPhoto();

      await as('admin').delete(`/taxons/${taxon.id}/photo`).expect(204);

      expect((await storefrontTaxon(taxon.id))?.photo).toBeNull();
      await waitForObjects([taxon.id], 0);
      await as('admin').delete(`/taxons/${taxon.id}/photo`).expect(404);
    });

    it('deletes the photos of a whole subtree with the taxon', async () => {
      const top = await withPhoto();
      const child = await withPhoto({ parentId: top.id });

      await as('admin').delete(`/taxons/${top.id}`).expect(204);

      const rows = await db
        .select()
        .from(taxonPhotos)
        .where(inArray(taxonPhotos.taxonId, [top.id, child.id]));
      expect(rows).toEqual([]);
      await waitForObjects([top.id, child.id], 0);
    });

    it('leaves nothing behind when the taxon is deleted during an upload', async () => {
      const taxon = await newTaxon();
      const file = await image(1500, 1500);

      const [upload, removal] = await Promise.all([
        as('admin').setPhoto(taxon.id, file),
        as('admin').delete(`/taxons/${taxon.id}`),
      ]);

      expect([200, 404]).toContain(upload.status);
      expect(removal.status).toBe(204);
      const rows = await db
        .select()
        .from(taxonPhotos)
        .where(inArray(taxonPhotos.taxonId, [taxon.id]));
      expect(rows).toEqual([]);
      await waitForObjects([taxon.id], 0);
    });

    it('refuses what is not an image and stores nothing', async () => {
      const taxon = await newTaxon();

      const { body } = await as('admin')
        .setPhoto(taxon.id, Buffer.from('%PDF-1.7 not an image'))
        .expect(400);

      expect(body).toMatchObject({ code: 'unsupported_image' });
      expect(await listKeys(taxon.id)).toEqual([]);
    });

    it('refuses a file over 15 MB with 400 image_too_large', async () => {
      const taxon = await newTaxon();
      const { body } = await as('admin')
        .setPhoto(taxon.id, Buffer.alloc(15 * 1024 * 1024 + 1))
        .expect(400);
      expect(body).toMatchObject({ code: 'image_too_large' });
    });

    it('answers 400 without a file and 404 for an unknown taxon', async () => {
      const taxon = await newTaxon();
      await server()
        .put(`/taxons/${taxon.id}/photo`)
        .set('Authorization', `Bearer ${tokens.admin}`)
        .expect(400);
      await as('admin')
        .setPhoto(randomUUID(), await image())
        .expect(404);
      await as('admin').delete(`/taxons/${randomUUID()}/photo`).expect(404);
    });

    it('forbids a florist, and anyone without a session', async () => {
      const taxon = await withPhoto();
      const file = await image();
      const url = `/taxons/${taxon.id}/photo`;

      await as('florist').setPhoto(taxon.id, file).expect(403);
      await as('florist').delete(url).expect(403);
      await server().put(url).attach('file', file, 'photo.png').expect(401);
      await server().delete(url).expect(401);

      expect((await storefrontTaxon(taxon.id))?.photo).toEqual(taxon.photo);
    });

    it('does not fail when the cleanup message is delivered a second time', async () => {
      const taxon = await withPhoto();
      const [storageKey] = await listKeys(taxon.id);
      const handler = app.get(TaxonPhotoService);
      const ctx = { signal: new AbortController().signal } as never;
      const payload = { taxonId: taxon.id, storageKey };

      await handler.deleteObject(payload, ctx);
      await expect(handler.deleteObject(payload, ctx)).resolves.toBeUndefined();

      expect(TAXON_PHOTO_DELETED_TOPIC).toBe('catalog.taxon-photo.deleted');
      expect(await listKeys(taxon.id)).toEqual([]);
    });
  });

  describe('text', () => {
    it('stores a trimmed text and clears it when empty', async () => {
      const taxon = await newTaxon({ description: '  For a birthday  ' });
      expect(taxon.description).toBe('For a birthday');

      const url = `/taxons/${taxon.id}`;
      const renamed = await as('admin').patch(url, { name: 'Other' });
      expect((renamed.body as Taxon).description).toBe('For a birthday');
      const cleared = await as('admin').patch(url, { description: '  ' });
      expect((cleared.body as Taxon).description).toBeNull();
      await as('admin')
        .patch(url, { description: 'x'.repeat(301) })
        .expect(400);
    });

    it('falls back to the base text and the base name separately', async () => {
      const taxon = await newTaxon({
        name: 'Базова',
        description: 'Базовий текст',
      });
      const url = `/taxons/${taxon.id}`;

      const { body } = await as('admin')
        .patch(url, { translations: { [en]: { description: 'Text' } } })
        .expect(200);
      expect((body as Taxon).translations).toEqual({
        [en]: { name: null, description: 'Text' },
      });
      expect(await storefrontTaxon(taxon.id, en)).toMatchObject({
        name: 'Базова',
        description: 'Text',
      });

      await as('admin')
        .patch(url, { translations: { [en]: { name: 'Base' } } })
        .expect(200);
      expect(await storefrontTaxon(taxon.id, en)).toMatchObject({
        name: 'Base',
        description: 'Базовий текст',
      });
    });
  });
});
