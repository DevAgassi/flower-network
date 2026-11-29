// Uses the real PostgreSQL and the real S3 service (RustFS): run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import {
  ListObjectsV2Command,
  S3Client,
  type _Object,
} from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  prices,
  productMedia,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import {
  MEDIA_DELETED_TOPIC,
  ProductMediaService,
} from '../src/catalog/media.service.js';
import { AppConfigService } from '../src/config/app-config.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { ObjectStorage } from '../src/storage/object-storage.js';

/** Every slug and SKU made here starts with the run's tag: easy cleanup. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Media {
  id: string;
  url: string;
  width: number;
  height: number;
  alt: string | null;
  variantId: string | null;
  position: number;
}

interface Product {
  id: string;
  slug: string;
  variants: { id: string; isMaster: boolean }[];
  media: Media[];
}

interface ErrorBody {
  statusCode: number;
  code?: string;
  message: unknown;
}

describe('Catalog: product photos (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let s3: S3Client;
  let bucket: string;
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
      put: (url: string, body: object) => auth(server().put(url)).send(body),
      delete: (url: string) => auth(server().delete(url)),
      upload: (
        productId: string,
        file: Buffer,
        opts: {
          filename?: string;
          contentType?: string;
          fields?: Record<string, string>;
        } = {},
      ) => {
        const req = auth(server().post(`/products/${productId}/media`));
        for (const [name, value] of Object.entries(opts.fields ?? {})) {
          req.field(name, value);
        }
        return req.attach('file', file, {
          filename: opts.filename ?? 'photo.png',
          contentType: opts.contentType ?? 'image/png',
        });
      },
    };
  };

  const tinyImage = (format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png') =>
    sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: { r: 200, g: 20, b: 60 },
      },
    })
      [format]()
      .toBuffer();

  const newProduct = async (): Promise<Product> => {
    const id = unique();
    const { body } = await as('admin')
      .post('/products', {
        name: `Rose ${id}`,
        slug: id,
        sku: id.toUpperCase(),
      })
      .expect(201);
    return body as Product;
  };
  const newVariant = async (productId: string): Promise<string> => {
    const { body } = await as('admin')
      .post(`/products/${productId}/variants`, {
        sku: `${unique()}-V`,
        position: 1,
      })
      .expect(201);
    return (body as { id: string }).id;
  };
  const getProduct = async (id: string): Promise<Product> => {
    const { body } = await as('florist').get(`/products/${id}`).expect(200);
    return body as Product;
  };
  const uploadOk = async (
    productId: string,
    fields: Record<string, string> = {},
  ): Promise<Media> => {
    const { body } = await as('admin')
      .upload(productId, await tinyImage(), { fields })
      .expect(201);
    return body as Media;
  };
  const listObjects = async (productId: string): Promise<_Object[]> => {
    const out: _Object[] = [];
    let token: string | undefined;
    do {
      const page = await s3.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: `media/products/${productId}/`,
          ContinuationToken: token,
        }),
      );
      out.push(...(page.Contents ?? []));
      token = page.NextContinuationToken;
    } while (token);
    return out;
  };
  /** Inserts rows directly, with keys that point at no object. */
  const fillRows = async (productId: string, count: number) => {
    await db.insert(productMedia).values(
      Array.from({ length: count }, (_, position) => ({
        productId,
        storageKey: `media/products/${productId}/${randomUUID()}.webp`,
        contentType: 'image/webp',
        width: 8,
        height: 8,
        byteSize: 100,
        position,
      })),
    );
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const config = app.get(AppConfigService);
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
        email: `e2e-media-${role}-${randomUUID()}@example.com`,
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
    if (ours.length) {
      const ids = ours.map((p) => p.id);
      const keys: string[] = [];
      for (const id of ids) {
        for (const object of await listObjects(id)) {
          if (object.Key) keys.push(object.Key);
        }
      }
      await app.get(ObjectStorage).deleteMany(keys);
      await db.delete(productMedia).where(inArray(productMedia.productId, ids));
      const variantRows = await db
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(prices).where(
        inArray(
          prices.variantId,
          variantRows.map((v) => v.id),
        ),
      );
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    s3.destroy();
    await app.close();
  });

  describe('upload', () => {
    it('stores a rotated, fitted WebP without metadata and lists it on the product', async () => {
      const product = await newProduct();
      const jpeg = await sharp({
        create: {
          width: 3000,
          height: 1000,
          channels: 3,
          background: { r: 10, g: 120, b: 40 },
        },
      })
        .withExif({
          IFD0: { Make: 'PhoneCam' },
          IFD3: { GPSLatitudeRef: 'N' },
        })
        .withMetadata({ orientation: 6 })
        .jpeg()
        .toBuffer();
      expect((await sharp(jpeg).metadata()).orientation).toBe(6);

      const { body } = await as('admin')
        .upload(product.id, jpeg, {
          filename: 'phone.jpg',
          contentType: 'image/jpeg',
        })
        .expect(201);
      const media = body as Media;

      expect(media).toMatchObject({
        width: 683,
        height: 2048,
        alt: null,
        variantId: null,
        position: 0,
      });
      const served = await fetch(media.url);
      expect(served.status).toBe(200);
      expect(served.headers.get('content-type')).toBe('image/webp');
      const stored = await sharp(
        Buffer.from(await served.arrayBuffer()),
      ).metadata();
      expect(stored).toMatchObject({
        format: 'webp',
        width: 683,
        height: 2048,
      });
      expect(stored.exif).toBeUndefined();

      expect((await getProduct(product.id)).media).toEqual([media]);
      const { body: page } = await as('florist')
        .get(`/products?q=${product.slug}`)
        .expect(200);
      const listed = (page as { items: Product[] }).items.find(
        (p) => p.id === product.id,
      );
      expect(listed?.media).toEqual([media]);
    });

    it('accepts PNG and WebP and appends them after each other', async () => {
      const product = await newProduct();
      const png = await as('admin')
        .upload(product.id, await tinyImage('png'))
        .expect(201);
      const webp = await as('admin')
        .upload(product.id, await tinyImage('webp'), {
          filename: 'photo.webp',
          contentType: 'image/webp',
        })
        .expect(201);

      expect((png.body as Media).position).toBe(0);
      expect((webp.body as Media).position).toBe(1);
    });

    it('stores a trimmed alt text and ignores an empty one', async () => {
      const product = await newProduct();

      const withAlt = await uploadOk(product.id, { alt: '  Red roses  ' });
      const empty = await uploadOk(product.id, { alt: '   ' });

      expect(withAlt.alt).toBe('Red roses');
      expect(empty.alt).toBeNull();
    });

    it('rejects PDF bytes that are named and typed as a JPEG', async () => {
      const product = await newProduct();

      const res = await as('admin')
        .upload(product.id, Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'), {
          filename: 'rose.jpg',
          contentType: 'image/jpeg',
        })
        .expect(400);

      expect((res.body as ErrorBody).code).toBe('unsupported_image');
    });

    it('rejects a GIF', async () => {
      const product = await newProduct();

      const res = await as('admin')
        .upload(product.id, await tinyImage('gif'), {
          filename: 'rose.gif',
          contentType: 'image/gif',
        })
        .expect(400);

      expect((res.body as ErrorBody).code).toBe('unsupported_image');
    });

    it('rejects a file over 15 MB with 400 image_too_large', async () => {
      const product = await newProduct();

      const res = await as('admin')
        .upload(product.id, Buffer.alloc(15 * 1024 * 1024 + 1024))
        .expect(400);

      expect((res.body as ErrorBody).code).toBe('image_too_large');
    });

    it('rejects a request without the file field', async () => {
      const product = await newProduct();

      await as('admin').post(`/products/${product.id}/media`, {}).expect(400);
      await server()
        .post(`/products/${product.id}/media`)
        .set('Authorization', `Bearer ${tokens.admin}`)
        .field('alt', 'no file')
        .expect(400);
    });

    it('answers 404 for an unknown product', async () => {
      await as('admin')
        .upload(randomUUID(), await tinyImage())
        .expect(404);
    });

    it('answers 404 for a soft-deleted product', async () => {
      const product = await newProduct();
      await as('admin').delete(`/products/${product.id}`).expect(204);

      await as('admin')
        .upload(product.id, await tinyImage())
        .expect(404);
      expect(await listObjects(product.id)).toHaveLength(0);
    });
  });

  describe('limit', () => {
    it('takes 20 photos and refuses the 21st', async () => {
      const product = await newProduct();
      const image = await tinyImage();
      for (let i = 0; i < 20; i++) {
        await as('admin').upload(product.id, image).expect(201);
      }

      const res = await as('admin').upload(product.id, image).expect(400);

      expect((res.body as ErrorBody).code).toBe('media_limit_reached');
      expect((await getProduct(product.id)).media).toHaveLength(20);
    });

    it('lets exactly one of two parallel uploads take the last place', async () => {
      const product = await newProduct();
      await fillRows(product.id, 19);
      const image = await tinyImage();

      const results = await Promise.all([
        as('admin').upload(product.id, image),
        as('admin').upload(product.id, image),
      ]);

      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 400,
      ]);
      const rejected = results.find((r) => r.status === 400);
      expect((rejected!.body as ErrorBody).code).toBe('media_limit_reached');
      const rows = await db
        .select({ id: productMedia.id })
        .from(productMedia)
        .where(eq(productMedia.productId, product.id));
      expect(rows).toHaveLength(20);
    });

    it('leaves no object behind when an upload is rejected at the limit', async () => {
      const product = await newProduct();
      await fillRows(product.id, 20);

      await as('admin')
        .upload(product.id, await tinyImage())
        .expect(400);

      expect(await listObjects(product.id)).toHaveLength(0);
    });

    it('leaves no object behind when parallel uploads race for the last place', async () => {
      const product = await newProduct();
      await fillRows(product.id, 19);
      const image = await tinyImage();

      await Promise.all([
        as('admin').upload(product.id, image),
        as('admin').upload(product.id, image),
      ]);

      expect(await listObjects(product.id)).toHaveLength(1);
    });
  });

  describe('variants', () => {
    it('binds a photo to a variant of the same product', async () => {
      const product = await newProduct();
      const variantId = await newVariant(product.id);

      const media = await uploadOk(product.id, { variantId });

      expect(media.variantId).toBe(variantId);
    });

    it('refuses a variant of another product', async () => {
      const product = await newProduct();
      const other = await newProduct();
      const foreign = await newVariant(other.id);

      await as('admin')
        .upload(product.id, await tinyImage(), {
          fields: { variantId: foreign },
        })
        .expect(400);
      expect(await listObjects(product.id)).toHaveLength(0);
    });

    it('lets the database refuse a photo bound to another product variant', async () => {
      const product = await newProduct();
      const other = await newProduct();
      const foreign = await newVariant(other.id);

      const failure = await db
        .insert(productMedia)
        .values({
          productId: product.id,
          variantId: foreign,
          storageKey: `media/products/${product.id}/${randomUUID()}.webp`,
          contentType: 'image/webp',
          width: 8,
          height: 8,
          byteSize: 100,
          position: 0,
        })
        .then(
          () => null,
          (error: unknown) => error as Error,
        );

      expect(String((failure?.cause as Error | undefined)?.message)).toContain(
        'product_media_variant_of_product_fk',
      );
    });

    it('moves the photos of a deleted variant to the product level', async () => {
      const product = await newProduct();
      const variantId = await newVariant(product.id);
      const media = await uploadOk(product.id, { variantId });

      await as('admin')
        .delete(`/products/${product.id}/variants/${variantId}`)
        .expect(204);

      const after = await getProduct(product.id);
      expect(after.media).toHaveLength(1);
      expect(after.media[0]).toMatchObject({ id: media.id, variantId: null });
    });
  });

  describe('update', () => {
    it('changes the alt text, trims it and clears it when empty', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);
      const url = `/products/${product.id}/media/${media.id}`;

      const set = await as('admin')
        .patch(url, { alt: '  Bouquet  ' })
        .expect(200);
      expect((set.body as Media).alt).toBe('Bouquet');

      const cleared = await as('admin').patch(url, { alt: '   ' }).expect(200);
      expect((cleared.body as Media).alt).toBeNull();
    });

    it('sets the variant of a photo and clears it again', async () => {
      const product = await newProduct();
      const variantId = await newVariant(product.id);
      const media = await uploadOk(product.id);
      const url = `/products/${product.id}/media/${media.id}`;

      const set = await as('admin').patch(url, { variantId }).expect(200);
      expect((set.body as Media).variantId).toBe(variantId);

      const cleared = await as('admin')
        .patch(url, { variantId: null })
        .expect(200);
      expect((cleared.body as Media).variantId).toBeNull();
    });

    it('refuses a variant of another product', async () => {
      const product = await newProduct();
      const other = await newProduct();
      const foreign = await newVariant(other.id);
      const media = await uploadOk(product.id);

      await as('admin')
        .patch(`/products/${product.id}/media/${media.id}`, {
          variantId: foreign,
        })
        .expect(400);
    });

    it('refuses an empty change', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);

      await as('admin')
        .patch(`/products/${product.id}/media/${media.id}`, {})
        .expect(400);
    });

    it('answers 404 for a photo of another product', async () => {
      const product = await newProduct();
      const other = await newProduct();
      const media = await uploadOk(other.id);

      await as('admin')
        .patch(`/products/${product.id}/media/${media.id}`, { alt: 'x' })
        .expect(404);
      expect((await getProduct(other.id)).media[0].alt).toBeNull();
    });
  });

  describe('order', () => {
    it('reorders the photos and keeps the order on the next read', async () => {
      const product = await newProduct();
      const [a, b, c] = [
        await uploadOk(product.id),
        await uploadOk(product.id),
        await uploadOk(product.id),
      ];

      const res = await as('admin')
        .put(`/products/${product.id}/media/order`, {
          mediaIds: [c.id, a.id, b.id],
        })
        .expect(200);

      const expected = [
        { id: c.id, position: 0 },
        { id: a.id, position: 1 },
        { id: b.id, position: 2 },
      ];
      expect(
        (res.body as Media[]).map(({ id, position }) => ({ id, position })),
      ).toEqual(expected);
      expect(
        (await getProduct(product.id)).media.map(({ id, position }) => ({
          id,
          position,
        })),
      ).toEqual(expected);
    });

    it('refuses an order that misses a photo', async () => {
      const product = await newProduct();
      const [a] = [await uploadOk(product.id), await uploadOk(product.id)];

      await as('admin')
        .put(`/products/${product.id}/media/order`, { mediaIds: [a.id] })
        .expect(400);
    });

    it('refuses an order that repeats a photo', async () => {
      const product = await newProduct();
      const [a] = [await uploadOk(product.id), await uploadOk(product.id)];

      await as('admin')
        .put(`/products/${product.id}/media/order`, {
          mediaIds: [a.id, a.id],
        })
        .expect(400);
    });

    it('refuses an order with a photo of another product', async () => {
      const product = await newProduct();
      const other = await newProduct();
      const mine = await uploadOk(product.id);
      const foreign = await uploadOk(other.id);

      await as('admin')
        .put(`/products/${product.id}/media/order`, {
          mediaIds: [mine.id, foreign.id],
        })
        .expect(400);
      await as('admin')
        .put(`/products/${product.id}/media/order`, {
          mediaIds: [foreign.id],
        })
        .expect(400);
    });
  });

  describe('delete', () => {
    it('removes the row at once and the object once the outbox delivers', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);

      await as('admin')
        .delete(`/products/${product.id}/media/${media.id}`)
        .expect(204);

      expect((await getProduct(product.id)).media).toEqual([]);
      // The relay of this app (and of any running API) delivers the message;
      // runOnce() only speeds it up. Whether the object still exists right
      // after the DELETE depends on that race, so it is not asserted.
      const relay = app.get(OutboxRelay);
      let status = 200;
      for (let attempt = 0; attempt < 20 && status === 200; attempt++) {
        await relay.runOnce();
        status = (await fetch(media.url)).status;
        if (status === 200) await new Promise((r) => setTimeout(r, 250));
      }
      expect([403, 404]).toContain(status);
      expect(await listObjects(product.id)).toHaveLength(0);
    });

    it('does not fail when the cleanup message is delivered a second time', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);
      await as('admin')
        .delete(`/products/${product.id}/media/${media.id}`)
        .expect(204);
      const payload = {
        mediaId: media.id,
        productId: product.id,
        storageKey: `media/products/${product.id}/${media.url.split('/').pop()}`,
      };
      const handler = app.get(ProductMediaService);
      const ctx = { signal: new AbortController().signal } as never;

      await handler.deleteObject(payload, ctx);
      await expect(handler.deleteObject(payload, ctx)).resolves.toBeUndefined();

      expect(MEDIA_DELETED_TOPIC).toBe('catalog.media.deleted');
      expect(await listObjects(product.id)).toHaveLength(0);
    });

    it('answers 404 for a photo that is already gone or foreign', async () => {
      const product = await newProduct();
      const other = await newProduct();
      const foreign = await uploadOk(other.id);

      await as('admin')
        .delete(`/products/${product.id}/media/${foreign.id}`)
        .expect(404);
      await as('admin')
        .delete(`/products/${product.id}/media/${randomUUID()}`)
        .expect(404);
      expect((await getProduct(other.id)).media).toHaveLength(1);
    });
  });

  describe('permissions', () => {
    it('forbids a florist to upload, change, reorder and delete photos', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);
      const base = `/products/${product.id}/media`;

      await as('florist')
        .upload(product.id, await tinyImage())
        .expect(403);
      await as('florist')
        .patch(`${base}/${media.id}`, { alt: 'x' })
        .expect(403);
      await as('florist')
        .put(`${base}/order`, { mediaIds: [media.id] })
        .expect(403);
      await as('florist').delete(`${base}/${media.id}`).expect(403);

      expect((await getProduct(product.id)).media).toEqual([media]);
    });

    it('lets a florist read the photos with a session', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);

      expect((await getProduct(product.id)).media).toEqual([media]);
    });

    it('answers 401 without a session', async () => {
      const product = await newProduct();
      const media = await uploadOk(product.id);
      const base = `/products/${product.id}/media`;

      await server()
        .post(base)
        .attach('file', await tinyImage(), 'photo.png')
        .expect(401);
      await server()
        .patch(`${base}/${media.id}`)
        .send({ alt: 'x' })
        .expect(401);
      await server()
        .put(`${base}/order`)
        .send({ mediaIds: [media.id] })
        .expect(401);
      await server().delete(`${base}/${media.id}`).expect(401);
      await server().get(`/products/${product.id}`).expect(401);
    });
  });
});
