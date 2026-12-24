// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  optionTypes,
  optionValues,
  productMedia,
  productMediaTranslations,
  products,
  productTranslations,
  productVariants,
  taxonomies,
  taxons,
} from '../src/catalog/catalog.schema.js';
import { PRODUCT_TRANSLATIONS } from '../src/catalog/catalog.translations.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import {
  localizedColumn,
  translationJoin,
} from '../src/i18n/content-translations.js';
import {
  locations,
  locationTranslations,
} from '../src/locations/locations.schema.js';

/** Every slug, SKU and name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

type Fields = Record<string, string | null>;
interface WithTranslations {
  id: string;
  name: string;
  translations: Record<string, Fields>;
}

describe('Content translations (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  /** A supported locale, as spelled in LOCALES. */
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
      post: (url: string, body: object) => auth(server().post(url)).send(body),
      patch: (url: string, body: object) =>
        auth(server().patch(url)).send(body),
      delete: (url: string) => auth(server().delete(url)),
    };
  };

  const newProduct = async (): Promise<WithTranslations> => {
    const id = unique();
    const { body } = await as('admin')
      .post('/products', {
        name: `Троянда ${id}`,
        slug: id,
        sku: id.toUpperCase(),
        description: 'Базовий опис',
      })
      .expect(201);
    return body as WithTranslations;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    locale = app.get(ContentLocales).locales[0];

    for (const role of ['admin', 'florist'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-i18n-${role}-${randomUUID()}@example.com`,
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
    await db.delete(users).where(inArray(users.id, userIds));
    const ours = await db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${TAG}%`));
    const ids = ours.map((p) => p.id);
    if (ids.length) {
      await db.delete(productMedia).where(inArray(productMedia.productId, ids));
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await db.delete(taxons).where(like(taxons.slug, `${TAG}%`));
    await db.delete(taxonomies).where(like(taxonomies.slug, `${TAG}%`));
    await db.delete(optionValues).where(like(optionValues.slug, `${TAG}%`));
    await db.delete(optionTypes).where(like(optionTypes.slug, `${TAG}%`));
    await db.delete(locations).where(like(locations.name, `${TAG}%`));
    await app.close();
  });

  describe('products', () => {
    it('stores a translation, returns it on the product, keeps the base name', async () => {
      const product = await newProduct();
      const { body } = await as('admin')
        .patch(`/products/${product.id}`, {
          translations: { [locale]: { name: ' Red rose ' } },
        })
        .expect(200);
      const updated = body as WithTranslations;
      expect(updated.name).toBe(product.name);
      expect(updated.translations).toEqual({
        [locale]: { name: 'Red rose', description: null },
      });

      const read = await as('florist')
        .get(`/products/${product.id}`)
        .expect(200);
      expect((read.body as WithTranslations).translations[locale].name).toBe(
        'Red rose',
      );

      const list = await as('admin')
        .get(`/products?q=${encodeURIComponent(product.name)}`)
        .expect(200);
      const items = (list.body as { items: Record<string, unknown>[] }).items;
      expect(items).toHaveLength(1);
      expect(items[0]).not.toHaveProperty('translations');
    });

    it('replaces a locale as a whole and deletes it through null or empty fields', async () => {
      const product = await newProduct();
      const url = `/products/${product.id}`;
      await as('admin')
        .patch(url, { translations: { [locale]: { name: 'Rose' } } })
        .expect(200);

      // An object replaces the row: the omitted name becomes null.
      const replaced = await as('admin')
        .patch(url, { translations: { [locale]: { description: 'Long' } } })
        .expect(200);
      expect((replaced.body as WithTranslations).translations).toEqual({
        [locale]: { name: null, description: 'Long' },
      });

      const emptied = await as('admin')
        .patch(url, {
          translations: { [locale]: { name: '  ', description: null } },
        })
        .expect(200);
      expect((emptied.body as WithTranslations).translations).toEqual({});

      await as('admin')
        .patch(url, { translations: { [locale]: { name: 'Rose' } } })
        .expect(200);
      const deleted = await as('admin')
        .patch(url, { translations: { [locale]: null } })
        .expect(200);
      expect((deleted.body as WithTranslations).translations).toEqual({});
    });

    it('rejects an unsupported locale with 400 unsupported_locale and changes nothing', async () => {
      const product = await newProduct();
      const { body } = await as('admin')
        .patch(`/products/${product.id}`, {
          name: `${TAG} renamed`,
          translations: { [locale]: { name: 'Rose' }, zz: { name: 'Zz' } },
        })
        .expect(400);
      expect(body).toMatchObject({ code: 'unsupported_locale' });
      const read = await as('admin').get(`/products/${product.id}`).expect(200);
      expect(read.body).toMatchObject({ name: product.name, translations: {} });
    });

    it('forbids a florist to write translations', async () => {
      const product = await newProduct();
      await as('florist')
        .patch(`/products/${product.id}`, {
          translations: { [locale]: { name: 'Rose' } },
        })
        .expect(403);
    });

    it('reads localized content with a per-field fallback to the base', async () => {
      const product = await newProduct();
      await as('admin')
        .patch(`/products/${product.id}`, {
          translations: { [locale]: { name: 'Red rose' } },
        })
        .expect(200);
      const read = (contentLocale: string | null) =>
        db
          .select({
            name: localizedColumn(productTranslations.name, products.name),
            description: localizedColumn<string | null>(
              productTranslations.description,
              products.description,
            ),
          })
          .from(products)
          .leftJoin(
            productTranslations,
            translationJoin(PRODUCT_TRANSLATIONS, products.id, contentLocale),
          )
          .where(eq(products.id, product.id));
      const contentLocales = app.get(ContentLocales);

      expect(await read(contentLocales.resolve(locale))).toEqual([
        { name: 'Red rose', description: 'Базовий опис' },
      ]);
      const base = [{ name: product.name, description: 'Базовий опис' }];
      expect(await read(null)).toEqual(base);
      expect(contentLocales.resolve('zz-ZZ')).toBeNull();
      expect(await read(contentLocales.resolve('zz-ZZ'))).toEqual(base);
    });

    it('deletes the translations with the product row (cascade)', async () => {
      const product = await newProduct();
      await as('admin')
        .patch(`/products/${product.id}`, {
          translations: { [locale]: { name: 'Rose' } },
        })
        .expect(200);
      await db
        .delete(productVariants)
        .where(eq(productVariants.productId, product.id));
      await db.delete(products).where(eq(products.id, product.id));
      expect(
        await db
          .select()
          .from(productTranslations)
          .where(eq(productTranslations.productId, product.id)),
      ).toEqual([]);
    });
  });

  describe('photos', () => {
    it('translates the alt text and drops the translation with the photo', async () => {
      const product = await newProduct();
      const mediaId = randomUUID();
      await db.insert(productMedia).values({
        id: mediaId,
        productId: product.id,
        storageKey: `media/products/${product.id}/${mediaId}.webp`,
        contentType: 'image/webp',
        width: 8,
        height: 8,
        byteSize: 10,
        position: 0,
      });
      const url = `/products/${product.id}/media/${mediaId}`;
      const { body } = await as('admin')
        .patch(url, { translations: { [locale]: { alt: 'A red rose' } } })
        .expect(200);
      expect(body).toMatchObject({
        alt: null,
        translations: { [locale]: { alt: 'A red rose' } },
      });
      const read = await as('admin').get(`/products/${product.id}`).expect(200);
      expect(
        (read.body as { media: { translations: unknown }[] }).media[0]
          .translations,
      ).toEqual({ [locale]: { alt: 'A red rose' } });

      await as('admin').delete(url).expect(204);
      expect(
        await db
          .select()
          .from(productMediaTranslations)
          .where(eq(productMediaTranslations.mediaId, mediaId)),
      ).toEqual([]);
    });
  });

  describe('taxonomies, taxons, option types and values', () => {
    it('writes and lists the translations of every entity', async () => {
      const taxonomySlug = unique();
      const taxonomy = (
        await as('admin')
          .post('/taxonomies', { name: 'Категорія', slug: taxonomySlug })
          .expect(201)
      ).body as WithTranslations;
      expect(taxonomy.translations).toEqual({});
      await as('admin')
        .patch(`/taxonomies/${taxonomy.id}`, {
          translations: { [locale]: { name: 'Category' } },
        })
        .expect(200);
      const taxonomyList = (await as('florist').get('/taxonomies').expect(200))
        .body as WithTranslations[];
      expect(
        taxonomyList.find((t) => t.id === taxonomy.id)?.translations,
      ).toEqual({ [locale]: { name: 'Category' } });

      const taxon = (
        await as('admin')
          .post(`/taxonomies/${taxonomy.id}/taxons`, {
            name: 'Троянди',
            slug: unique(),
          })
          .expect(201)
      ).body as WithTranslations;
      const patchedTaxon = await as('admin')
        .patch(`/taxons/${taxon.id}`, {
          position: 3,
          translations: { [locale]: { name: 'Roses' } },
        })
        .expect(200);
      expect(patchedTaxon.body).toMatchObject({
        position: 3,
        translations: { [locale]: { name: 'Roses' } },
      });
      const tree = (
        await as('admin').get(`/taxonomies/${taxonomy.id}/taxons`).expect(200)
      ).body as WithTranslations[];
      expect(tree[0].translations).toEqual({
        [locale]: { name: 'Roses', description: null },
      });

      const type = (
        await as('admin')
          .post('/option-types', { name: 'Довжина', slug: unique() })
          .expect(201)
      ).body as WithTranslations;
      const value = (
        await as('admin')
          .post(`/option-types/${type.id}/values`, {
            name: '60 см',
            slug: unique(),
          })
          .expect(201)
      ).body as WithTranslations;
      await as('admin')
        .patch(`/option-types/${type.id}`, {
          translations: { [locale]: { name: 'Length' } },
        })
        .expect(200);
      const patchedValue = await as('admin')
        .patch(`/option-values/${value.id}`, {
          translations: { [locale]: { name: '60 cm' } },
        })
        .expect(200);
      expect(patchedValue.body).toMatchObject({
        name: '60 см',
        translations: { [locale]: { name: '60 cm' } },
      });
      const types = (await as('admin').get('/option-types').expect(200))
        .body as (WithTranslations & { values: WithTranslations[] })[];
      const listed = types.find((t) => t.id === type.id);
      expect(listed?.translations).toEqual({ [locale]: { name: 'Length' } });
      expect(listed?.values[0].translations).toEqual({
        [locale]: { name: '60 cm' },
      });

      await as('admin')
        .patch(`/option-values/${value.id}`, { translations: { zz: null } })
        .expect(400);
    });
  });

  describe('locations', () => {
    it('translates name and address with a per-field fallback and cascades on delete', async () => {
      const location = (
        await as('admin')
          .post('/locations', {
            name: `${TAG} Поділ`,
            kind: 'warehouse',
            address: 'Хрещатик 1, Київ',
          })
          .expect(201)
      ).body as WithTranslations;
      expect(location.translations).toEqual({});
      const { body } = await as('admin')
        .patch(`/locations/${location.id}`, {
          translations: { [locale]: { address: 'Khreshchatyk 1, Kyiv' } },
        })
        .expect(200);
      expect(body).toMatchObject({
        name: `${TAG} Поділ`,
        translations: {
          [locale]: { name: null, address: 'Khreshchatyk 1, Kyiv' },
        },
      });
      const read = await as('florist')
        .get(`/locations/${location.id}`)
        .expect(200);
      expect((read.body as WithTranslations).translations).toEqual(
        (body as WithTranslations).translations,
      );

      await db.delete(locations).where(eq(locations.id, location.id));
      expect(
        await db
          .select()
          .from(locationTranslations)
          .where(eq(locationTranslations.locationId, location.id)),
      ).toEqual([]);
    });
  });
});
