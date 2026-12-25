// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, or } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  optionTypes,
  optionValues,
  prices,
  productMedia,
  productMediaTranslations,
  productOptionTypes,
  products,
  productTaxons,
  productVariants,
  taxonomies,
  taxons,
  variantComponents,
  variantOptionValues,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { locationStocks } from '../src/inventory/inventory.schema.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';

/** Every slug and SKU made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Card {
  id: string;
  slug: string;
  name: string;
  image: { url: string; alt: string | null } | null;
  priceMin: string;
  priceMax: string;
}
interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
interface Named {
  id: string;
  slug: string;
  name: string;
}
interface StorefrontProduct extends Named {
  description: string | null;
  media: { id: string; alt: string | null; variantId: string | null }[];
  optionTypes: (Named & { values: Named[] })[];
  variants: {
    id: string;
    sku: string;
    optionValueIds: string[];
    price: string;
    components: { name: string; options: string[]; qty: number }[];
  }[];
  taxons: (Named & { taxonomySlug: string; path: string })[];
}

describe('Storefront catalog (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  /** A supported locale, as spelled in LOCALES. */
  let locale: string;
  let adminId: string;
  let token: string;
  let counter = 0;
  let SHOP_A: string;
  let SHOP_B: string;
  let WAREHOUSE: string;
  let ARCHIVED_SHOP: string;

  const unique = () => `${TAG}-${++counter}`;
  const server = () => request(app.getHttpServer());
  const admin = {
    post: (url: string, body: object) =>
      server().post(url).set('Authorization', `Bearer ${token}`).send(body),
    patch: (url: string, body: object) =>
      server().patch(url).set('Authorization', `Bearer ${token}`).send(body),
    put: (url: string, body: object) =>
      server().put(url).set('Authorization', `Bearer ${token}`).send(body),
    delete: (url: string) =>
      server().delete(url).set('Authorization', `Bearer ${token}`),
  };
  /** Anonymous: no Authorization header. */
  const get = (url: string) => server().get(url);

  const newProduct = async (
    opts: { price?: string; active?: boolean; name?: string } = {},
  ): Promise<{ id: string; slug: string; masterId: string }> => {
    const slug = unique();
    const { body } = await admin
      .post('/products', {
        name: opts.name ?? `Rose ${slug}`,
        slug,
        sku: slug.toUpperCase(),
        description: 'Base description',
        ...(opts.price ? { price: opts.price } : {}),
      })
      .expect(201);
    if (opts.active ?? true) {
      await admin
        .patch(`/products/${body.id}`, { status: 'active' })
        .expect(200);
    }
    return { id: body.id, slug, masterId: body.variants[0].id };
  };

  const addVariant = async (
    productId: string,
    optionValueIds: string[],
    price?: string,
  ): Promise<string> => {
    const { body } = await admin
      .post(`/products/${productId}/variants`, {
        sku: unique().toUpperCase(),
        optionValueIds,
        ...(price ? { price } : {}),
      })
      .expect(201);
    return body.id as string;
  };

  const newOptionType = async (values: string[]) => {
    const slug = unique();
    const { body: type } = await admin
      .post('/option-types', { name: `Type ${slug}`, slug })
      .expect(201);
    const ids: string[] = [];
    for (const name of values) {
      const { body } = await admin
        .post(`/option-types/${type.id}/values`, { name, slug: unique() })
        .expect(201);
      ids.push(body.id as string);
    }
    return { id: type.id as string, slug, values: ids };
  };

  /** A taxonomy with a parent and a child taxon. */
  const newTree = async () => {
    const slug = unique();
    const { body: taxonomy } = await admin
      .post('/taxonomies', { name: `Tree ${slug}`, slug })
      .expect(201);
    const parentSlug = unique();
    const { body: parent } = await admin
      .post(`/taxonomies/${taxonomy.id}/taxons`, {
        name: 'Flowers',
        slug: parentSlug,
      })
      .expect(201);
    const childSlug = unique();
    const { body: child } = await admin
      .post(`/taxonomies/${taxonomy.id}/taxons`, {
        name: 'Roses',
        slug: childSlug,
        parentId: parent.id,
      })
      .expect(201);
    return {
      id: taxonomy.id as string,
      slug,
      parent: parent.id as string,
      child: child.id as string,
    };
  };

  const link = (productId: string, taxonIds: string[]) =>
    admin.put(`/products/${productId}/taxons`, { taxonIds }).expect(200);

  const idsOf = (values: { id: string }[]) => values.map((v) => v.id).sort();

  const addPhoto = async (
    productId: string,
    photo: { variantId?: string; position: number; alt: string },
  ): Promise<void> => {
    await db.insert(productMedia).values({
      ...photo,
      productId,
      storageKey: `media/products/${productId}/${randomUUID()}.webp`,
      contentType: 'image/webp',
      width: 800,
      height: 600,
      byteSize: 1000,
    });
  };

  const slugsIn = async (query: string): Promise<string[]> => {
    const { body } = await get(`/storefront/products?${query}`).expect(200);
    return (body as Page<Card>).items.map((i) => i.slug).sort();
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    locale = app.get(ContentLocales).locales[0];

    const user = await app.get(UsersService).create({
      email: `e2e-sf-admin-${randomUUID()}@example.com`,
      name: 'E2E admin',
      password: randomUUID(),
      role: 'admin',
    });
    adminId = user.id;

    const directory = app.get(LocationsService);
    const place = (suffix: string, kind: 'store' | 'warehouse') =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind,
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    [SHOP_A, SHOP_B, WAREHOUSE, ARCHIVED_SHOP] = (
      await Promise.all([
        place('A', 'store'),
        place('B', 'store'),
        place('warehouse', 'warehouse'),
        place('archived', 'store'),
      ])
    ).map((l) => l.id);
    await directory.update(ARCHIVED_SHOP, { status: 'archived' });
    token = (await app.get(SessionStore).create(user.id)).token;
  });

  afterAll(async () => {
    if (!app) return;
    if (adminId) {
      await app.get(SessionStore).revokeAll(adminId);
      await db.delete(users).where(eq(users.id, adminId));
    }
    const ids = (
      await db
        .select({ id: products.id })
        .from(products)
        .where(like(products.slug, `${TAG}%`))
    ).map((p) => p.id);
    if (ids.length) {
      const variantIds = (
        await db
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, ids))
      ).map((v) => v.id);
      if (variantIds.length) {
        await db
          .delete(locationStocks)
          .where(inArray(locationStocks.variantId, variantIds));
        await db
          .delete(variantComponents)
          .where(
            or(
              inArray(variantComponents.kitVariantId, variantIds),
              inArray(variantComponents.componentVariantId, variantIds),
            ),
          );
        await db
          .delete(variantOptionValues)
          .where(inArray(variantOptionValues.variantId, variantIds));
        await db.delete(prices).where(inArray(prices.variantId, variantIds));
      }
      await db.delete(productMedia).where(inArray(productMedia.productId, ids));
      await db
        .delete(productOptionTypes)
        .where(inArray(productOptionTypes.productId, ids));
      await db
        .delete(productTaxons)
        .where(inArray(productTaxons.productId, ids));
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    const locationIds = [SHOP_A, SHOP_B, WAREHOUSE, ARCHIVED_SHOP].filter(
      Boolean,
    );
    if (locationIds.length) {
      await db
        .delete(locationStocks)
        .where(inArray(locationStocks.locationId, locationIds));
      await db.delete(locations).where(inArray(locations.id, locationIds));
    }
    await db.delete(taxons).where(like(taxons.slug, `${TAG}%`));
    await db.delete(taxonomies).where(like(taxonomies.slug, `${TAG}%`));
    await db.delete(optionValues).where(like(optionValues.slug, `${TAG}%`));
    await db.delete(optionTypes).where(like(optionTypes.slug, `${TAG}%`));
    await app.close();
  });

  describe('visibility', () => {
    it('lists only active, live products with a priced sellable variant, without a session', async () => {
      const tree = await newTree();
      const visible = await newProduct({ price: '1500' });
      const draft = await newProduct({ price: '1500', active: false });
      const unpriced = await newProduct();
      const deleted = await newProduct({ price: '1500' });
      // Master priced, but a non-master variant without a price hides it.
      const hiddenMaster = await newProduct({ price: '1500' });
      const type = await newOptionType(['Red']);
      await admin
        .put(`/products/${hiddenMaster.id}/option-types`, {
          optionTypeIds: [type.id],
        })
        .expect(200);
      await addVariant(hiddenMaster.id, [type.values[0]]);
      for (const p of [visible, draft, unpriced, deleted, hiddenMaster]) {
        await link(p.id, [tree.child]);
      }
      await admin.delete(`/products/${deleted.id}`).expect(204);

      expect(await slugsIn(`taxonId=${tree.child}`)).toEqual([visible.slug]);
      await get(`/storefront/products/${visible.slug}`).expect(200);
      for (const p of [draft, unpriced, deleted, hiddenMaster]) {
        await get(`/storefront/products/${p.slug}`).expect(404);
      }
      await get(`/storefront/products/${unique()}`).expect(404);
      // PostgreSQL refuses a NUL in a text, which would be a 500.
      await get('/storefront/products/%00').expect(400);
      await get('/storefront/pages/%00').expect(400);
    });

    it('lists the product in the sitemap and leaves hidden ones out', async () => {
      const visible = await newProduct({ price: '900' });
      const draft = await newProduct({ price: '900', active: false });
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const { body } = await get(
          `/storefront/sitemap?limit=1000${cursor ? `&cursor=${cursor}` : ''}`,
        ).expect(200);
        const page = body as Page<{ slug: string; updatedAt: string }>;
        for (const item of page.items) seen.add(item.slug);
        cursor = page.nextCursor;
      } while (cursor && !seen.has(visible.slug));
      expect(seen.has(visible.slug)).toBe(true);
      expect(seen.has(draft.slug)).toBe(false);
    });

    it('pages with a cursor, newest first, and gives the price range', async () => {
      const tree = await newTree();
      const type = await newOptionType(['S', 'L']);
      const older = await newProduct({ price: '700' });
      const newer = await newProduct();
      await admin
        .put(`/products/${newer.id}/option-types`, { optionTypeIds: [type.id] })
        .expect(200);
      await addVariant(newer.id, [type.values[0]], '1000');
      await addVariant(newer.id, [type.values[1]], '2500');
      await link(older.id, [tree.child]);
      await link(newer.id, [tree.child]);

      const first = (
        await get(`/storefront/products?taxonId=${tree.child}&limit=1`).expect(
          200,
        )
      ).body as Page<Card>;
      expect(first.items.map((i) => i.slug)).toEqual([newer.slug]);
      expect(first.items[0]).toMatchObject({
        priceMin: '1000',
        priceMax: '2500',
      });
      const second = (
        await get(
          `/storefront/products?taxonId=${tree.child}&limit=1&cursor=${first.nextCursor}`,
        ).expect(200)
      ).body as Page<Card>;
      expect(second.items.map((i) => i.slug)).toEqual([older.slug]);
      expect(second.items[0]).toMatchObject({
        priceMin: '700',
        priceMax: '700',
      });
      expect(second.nextCursor).toBeNull();
    });
  });

  describe('filters', () => {
    it('includes the whole taxon subtree and rejects an unknown taxon', async () => {
      const tree = await newTree();
      const inChild = await newProduct({ price: '100' });
      const inParent = await newProduct({ price: '100' });
      await link(inChild.id, [tree.child]);
      await link(inParent.id, [tree.parent]);

      expect(await slugsIn(`taxonId=${tree.parent}`)).toEqual(
        [inChild.slug, inParent.slug].sort(),
      );
      expect(await slugsIn(`taxonId=${tree.child}`)).toEqual([inChild.slug]);
      await get(`/storefront/products?taxonId=${randomUUID()}`).expect(400);
    });

    it('matches taxons: OR inside a taxonomy, AND across taxonomies', async () => {
      const flowers = await newTree();
      const { body: sibling } = await admin
        .post(`/taxonomies/${flowers.id}/taxons`, {
          name: 'Bouquets',
          slug: unique(),
        })
        .expect(201);
      const bouquets = sibling.id as string;
      const { parent: birthday, child: anniversary } = await newTree();
      const products = await Promise.all(
        [
          [flowers.child, anniversary],
          [flowers.child],
          [bouquets, birthday],
          [birthday],
        ].map(async (taxonIds) => {
          const product = await newProduct({ price: '100' });
          await link(product.id, taxonIds);
          return product.slug;
        }),
      );
      const [roseBirthday, rose, bouquetBirthday, giftBirthday] = products;
      const found = (...taxonIds: string[]) =>
        slugsIn(`taxonIds=${taxonIds.join(',')}`);

      expect(await found(birthday)).toEqual(
        [roseBirthday, bouquetBirthday, giftBirthday].sort(),
      );
      // A parent holds what is below it.
      expect(await found(flowers.parent, birthday)).toEqual([roseBirthday]);
      expect(await found(flowers.parent, bouquets, birthday)).toEqual(
        [roseBirthday, bouquetBirthday].sort(),
      );
      expect(await found(bouquets, anniversary)).toEqual([]);
      // The category of the page is a filter of its own.
      expect(
        await slugsIn(
          `taxonId=${flowers.parent}&taxonIds=${bouquets.toUpperCase()}`,
        ),
      ).toEqual([]);
      expect(
        await slugsIn(`taxonId=${birthday}&taxonIds=${flowers.child}`),
      ).toEqual([roseBirthday]);

      const usable = async (query: string) => {
        const { body } = await get(`/storefront/filters?${query}`).expect(200);
        return {
          trees: [...body.taxonomyIds].sort(),
          taxons: idsOf(body.taxons),
        };
      };
      expect(await usable(`taxonId=${flowers.child}`)).toMatchObject({
        taxons: [flowers.parent, flowers.child, birthday, anniversary].sort(),
      });
      // Of the other tree what goes with bouquets, of their own every one.
      const withBouquets = await usable(
        `taxonId=${birthday}&taxonIds=${bouquets}`,
      );
      expect(withBouquets.taxons).toEqual(
        [flowers.parent, flowers.child, bouquets, birthday].sort(),
      );
      expect(withBouquets.trees).toHaveLength(2);

      // Unknown and deleted ids are ignored next to a known one; alone they
      // find nothing.
      expect(await found(randomUUID(), flowers.child)).toEqual(
        [rose, roseBirthday].sort(),
      );
      await admin.delete(`/taxons/${anniversary}`).expect(204);
      expect(await found(anniversary)).toEqual([]);
      const { body: lost } = await get(
        `/storefront/filters?taxonId=${flowers.child}&taxonIds=${randomUUID()}`,
      ).expect(200);
      expect(idsOf(lost.taxons)).toContain(flowers.child);
      expect(lost).toMatchObject({
        total: 0,
        optionValues: [],
        locations: [],
        priceMin: null,
        priceMax: null,
      });
      await get('/storefront/products?taxonIds=nope').expect(400);
    });

    it('matches option values on one variant: OR inside a type, AND across types', async () => {
      const tree = await newTree();
      const color = await newOptionType(['Red', 'White']);
      const length = await newOptionType(['50 cm', '60 cm']);
      const [red, white] = color.values;
      const [cm50, cm60] = length.values;
      const a = await newProduct();
      const b = await newProduct();
      for (const p of [a, b]) {
        await admin
          .put(`/products/${p.id}/option-types`, {
            optionTypeIds: [color.id, length.id],
          })
          .expect(200);
        await link(p.id, [tree.child]);
      }
      await addVariant(a.id, [red, cm50], '100');
      await addVariant(a.id, [white, cm60], '100');
      await addVariant(b.id, [red, cm60], '100');
      const by = (ids: string[]) =>
        slugsIn(`taxonId=${tree.child}&optionValueIds=${ids.join(',')}`);

      expect(await by([red])).toEqual([a.slug, b.slug].sort());
      expect(await by([red, white])).toEqual([a.slug, b.slug].sort());
      // A has red and 60 cm, but on different variants.
      expect(await by([red, cm60])).toEqual([b.slug]);
      expect(await by([white, cm50])).toEqual([]);
      // An unknown value is ignored rather than failing the page...
      expect(await by([red, randomUUID()])).toEqual([a.slug, b.slug].sort());
      // ...but a filter of unknown values only matches nothing.
      expect(await by([randomUUID()])).toEqual([]);
      await get('/storefront/products?optionValueIds=nope').expect(400);
    });

    it('matches the price range with both ends, on the variant of the options', async () => {
      const tree = await newTree();
      const type = await newOptionType(['Short', 'Long']);
      const [short, long] = type.values;
      const plain = await newProduct({ price: '300' });
      const ranged = await newProduct();
      await admin
        .put(`/products/${ranged.id}/option-types`, {
          optionTypeIds: [type.id],
        })
        .expect(200);
      await addVariant(ranged.id, [short], '100');
      await addVariant(ranged.id, [long], '500');
      await link(plain.id, [tree.child]);
      await link(ranged.id, [tree.child]);
      const by = (query: string) => slugsIn(`taxonId=${tree.child}&${query}`);

      expect(await by('priceFrom=300')).toEqual(
        [plain.slug, ranged.slug].sort(),
      );
      expect(await by('priceTo=300')).toEqual([plain.slug, ranged.slug].sort());
      expect(await by('priceFrom=300&priceTo=300')).toEqual([plain.slug]);
      expect(await by('priceTo=100')).toEqual([ranged.slug]);
      expect(await by('priceFrom=501')).toEqual([]);
      // Between its two variants the product has nothing to sell.
      expect(await by('priceFrom=101&priceTo=499')).toEqual([plain.slug]);
      // The long one costs 500, the price of the short one does not count.
      expect(await by(`optionValueIds=${long}&priceTo=499`)).toEqual([]);
      expect(await by(`optionValueIds=${long}&priceTo=500`)).toEqual([
        ranged.slug,
      ]);
      for (const bad of ['-1', '1.5', 'nope', '99999999999']) {
        await get(`/storefront/products?priceFrom=${bad}`).expect(400);
      }
    });

    it('sorts by the lowest price and pages through equal prices', async () => {
      const tree = await newTree();
      const type = await newOptionType(['Short', 'Long']);
      const dear = await newProduct({ price: '900' });
      const equalOld = await newProduct({ price: '300' });
      const equalNew = await newProduct({ price: '300' });
      const ranged = await newProduct();
      await admin
        .put(`/products/${ranged.id}/option-types`, {
          optionTypeIds: [type.id],
        })
        .expect(200);
      await addVariant(ranged.id, [type.values[0]], '1500');
      await addVariant(ranged.id, [type.values[1]], '200');
      for (const p of [dear, equalOld, equalNew, ranged]) {
        await link(p.id, [tree.child]);
      }

      /** Every page of one product, in order. */
      const walk = async (sort: string) => {
        const slugs: string[] = [];
        let cursor: string | null = null;
        do {
          const { body } = await get(
            `/storefront/products?taxonId=${tree.child}&limit=1&sort=${sort}${cursor ? `&cursor=${cursor}` : ''}`,
          ).expect(200);
          const page = body as Page<Card>;
          slugs.push(...page.items.map((i) => i.slug));
          cursor = page.nextCursor;
        } while (cursor && slugs.length < 10);
        return slugs;
      };

      expect(await walk('price_asc')).toEqual(
        [ranged, equalNew, equalOld, dear].map((p) => p.slug),
      );
      expect(await walk('price_desc')).toEqual(
        [dear, equalNew, equalOld, ranged].map((p) => p.slug),
      );
      expect(await walk('newest')).toEqual(
        [ranged, equalNew, equalOld, dear].map((p) => p.slug),
      );

      const id = randomUUID();
      const list = '/storefront/products?limit=1';
      await get(`${list}&sort=price_asc&cursor=${id}`).expect(400);
      await get(`${list}&cursor=300_${id}`).expect(400);
      await get(`${list}&sort=price_asc&cursor=x_${id}`).expect(400);
      await get(`${list}&sort=cheap`).expect(400);
    });

    it('searches the name in the requested locale', async () => {
      const product = await newProduct({ price: '100' });
      const term = `${TAG}zz${counter}`;
      await admin
        .patch(`/products/${product.id}`, {
          translations: { [locale]: { name: `Bloom ${term}` } },
        })
        .expect(200);

      expect(await slugsIn(`q=${term}&locale=${locale}`)).toEqual([
        product.slug,
      ]);
      expect(await slugsIn(`q=${term}`)).toEqual([]);
      await get('/storefront/products?q=a').expect(400);
    });
  });

  describe('content', () => {
    it('returns the product in the requested locale with per-field fallback', async () => {
      const tree = await newTree();
      const type = await newOptionType(['Red', 'Unused']);
      const product = await newProduct();
      await admin
        .put(`/products/${product.id}/option-types`, {
          optionTypeIds: [type.id],
        })
        .expect(200);
      const variantId = await addVariant(product.id, [type.values[0]], '4200');
      await link(product.id, [tree.child]);
      await admin
        .patch(`/products/${product.id}`, {
          translations: { [locale]: { name: 'Translated rose' } },
        })
        .expect(200);
      await admin
        .patch(`/option-values/${type.values[0]}`, {
          translations: { [locale]: { name: 'Translated red' } },
        })
        .expect(200);
      await admin
        .patch(`/taxons/${tree.child}`, {
          translations: { [locale]: { name: 'Translated roses' } },
        })
        .expect(200);
      const [photo] = await db
        .insert(productMedia)
        .values({
          productId: product.id,
          storageKey: `media/products/${product.id}/${randomUUID()}.webp`,
          contentType: 'image/webp',
          width: 800,
          height: 600,
          byteSize: 1000,
          alt: 'Base alt',
          position: 0,
        })
        .returning();
      await db
        .insert(productMediaTranslations)
        .values({ mediaId: photo.id, locale, alt: 'Translated alt' });

      const { body } = await get(
        `/storefront/products/${product.slug}?locale=${locale}`,
      ).expect(200);
      const read = body as StorefrontProduct;
      expect(read).toMatchObject({
        id: product.id,
        name: 'Translated rose',
        description: 'Base description',
      });
      expect(read.media).toEqual([
        expect.objectContaining({ id: photo.id, alt: 'Translated alt' }),
      ]);
      expect(read.optionTypes).toEqual([
        {
          id: type.id,
          slug: type.slug,
          name: `Type ${type.slug}`,
          values: [expect.objectContaining({ name: 'Translated red' })],
        },
      ]);
      expect(read.variants).toEqual([
        expect.objectContaining({
          id: variantId,
          optionValueIds: [type.values[0]],
          price: '4200',
        }),
      ]);
      expect(read.taxons).toEqual([
        expect.objectContaining({
          id: tree.child,
          taxonomySlug: tree.slug,
          name: 'Translated roses',
        }),
      ]);

      const card = (
        (
          await get(
            `/storefront/products?taxonId=${tree.child}&locale=${locale}`,
          ).expect(200)
        ).body as Page<Card>
      ).items[0];
      expect(card).toMatchObject({
        name: 'Translated rose',
        image: { alt: 'Translated alt' },
      });

      // An unsupported locale is the base content, not an error.
      const base = (
        await get(`/storefront/products/${product.slug}?locale=xx`).expect(200)
      ).body as StorefrontProduct;
      expect(base.name).toBe(`Rose ${product.slug}`);
      expect(base.media[0].alt).toBe('Base alt');
    });

    it('returns the composition of a bouquet in recipe order, without ids or prices', async () => {
      const colour = await newOptionType(['Red']);
      const length = await newOptionType(['60 cm']);
      const rose = await newProduct();
      await admin
        .put(`/products/${rose.id}/option-types`, {
          optionTypeIds: [length.id, colour.id],
        })
        .expect(200);
      const stem = await addVariant(
        rose.id,
        [colour.values[0], length.values[0]],
        '4200',
      );
      await admin
        .patch(`/products/${rose.id}`, {
          translations: { [locale]: { name: 'Translated rose' } },
        })
        .expect(200);
      await admin
        .patch(`/option-values/${colour.values[0]}`, {
          translations: { [locale]: { name: 'Translated red' } },
        })
        .expect(200);
      // A component is never sold on its own here: no price, a draft.
      const wrap = await newProduct({ active: false, name: 'Paper' });
      const kit = await newProduct({ price: '90000' });
      await admin
        .put(`/products/${kit.id}/variants/${kit.masterId}/composition`, {
          kitType: 'made_to_order',
          components: [
            { variantId: wrap.masterId, qty: 1 },
            { variantId: stem, qty: 11 },
          ],
        })
        .expect(200);

      const read = async (slug: string, query = '') =>
        (await get(`/storefront/products/${slug}${query}`).expect(200))
          .body as StorefrontProduct;

      expect(
        (await read(kit.slug, `?locale=${locale}`)).variants[0].components,
      ).toEqual([
        { name: 'Paper', options: [], qty: 1 },
        {
          name: 'Translated rose',
          options: ['60 cm', 'Translated red'],
          qty: 11,
        },
      ]);
      expect((await read(kit.slug)).variants[0].components[1]).toEqual({
        name: `Rose ${rose.slug}`,
        options: ['60 cm', 'Red'],
        qty: 11,
      });
      expect((await read(rose.slug)).variants[0].components).toEqual([]);
    });

    it('describes the variants of cart and order lines, sold or not', async () => {
      const colour = await newOptionType(['Red', 'White']);
      const length = await newOptionType(['60 cm']);
      const [red, white] = colour.values;
      const rose = await newProduct();
      await admin
        .put(`/products/${rose.id}/option-types`, {
          optionTypeIds: [length.id, colour.id],
        })
        .expect(200);
      const redRose = await addVariant(rose.id, [red, length.values[0]], '100');
      const whiteRose = await addVariant(
        rose.id,
        [white, length.values[0]],
        '100',
      );
      await admin
        .patch(`/products/${rose.id}`, {
          translations: { [locale]: { name: 'Translated rose' } },
        })
        .expect(200);
      await admin
        .patch(`/option-values/${red}`, {
          translations: { [locale]: { name: 'Translated red' } },
        })
        .expect(200);
      await addPhoto(rose.id, {
        variantId: redRose,
        position: 0,
        alt: 'Red one',
      });
      await addPhoto(rose.id, { position: 1, alt: 'Any' });
      const cards = async (query: string) => {
        const { body } = await get(`/storefront/variants?${query}`).expect(200);
        return new Map(
          (body.items as { id: string }[]).map((item) => [item.id, item]),
        );
      };

      const sold = await cards(
        `ids=${redRose},${whiteRose},${randomUUID()}&locale=${locale}`,
      );
      expect(sold.size).toBe(2);
      expect(sold.get(redRose)).toEqual({
        id: redRose,
        productSlug: rose.slug,
        productName: 'Translated rose',
        options: ['60 cm', 'Translated red'],
        image: {
          url: expect.stringContaining(rose.id) as string,
          width: 800,
          height: 600,
          alt: 'Red one',
        },
      });
      // Not the photo of the red one.
      expect(sold.get(whiteRose)).toMatchObject({
        options: ['60 cm', 'White'],
        image: { alt: 'Any' },
      });

      // Withdrawn from sale: the line keeps its look, the page is gone.
      await admin
        .patch(`/products/${rose.id}`, { status: 'draft' })
        .expect(200);
      expect((await cards(`ids=${redRose}`)).get(redRose)).toMatchObject({
        productSlug: null,
        productName: `Rose ${rose.slug}`,
        image: { alt: 'Red one' },
      });

      const bare = await newProduct({ price: '100' });
      expect(
        (await cards(`ids=${bare.masterId}`)).get(bare.masterId),
      ).toMatchObject({ productSlug: bare.slug, options: [], image: null });

      await get('/storefront/variants').expect(400);
      await get('/storefront/variants?ids=nope').expect(400);
      const many = Array.from({ length: 101 }, () => randomUUID()).join(',');
      await get(`/storefront/variants?ids=${many}`).expect(400);
    });

    it('returns taxonomies depth-first and option types with translated names', async () => {
      const tree = await newTree();
      const type = await newOptionType(['Red']);
      await admin
        .patch(`/taxonomies/${tree.id}`, {
          translations: { [locale]: { name: 'Translated tree' } },
        })
        .expect(200);
      await admin
        .patch(`/option-types/${type.id}`, {
          translations: { [locale]: { name: 'Translated type' } },
        })
        .expect(200);

      const { body } = await get(
        `/storefront/taxonomies?locale=${locale}`,
      ).expect(200);
      const taxonomy = (
        body as { items: (Named & { taxons: Record<string, unknown>[] })[] }
      ).items.find((t) => t.id === tree.id);
      expect(taxonomy?.name).toBe('Translated tree');
      expect(taxonomy?.taxons.map((t) => [t.id, t.parentId, t.depth])).toEqual([
        [tree.parent, null, 1],
        [tree.child, tree.parent, 2],
      ]);

      const types = (
        await get(`/storefront/option-types?locale=${locale}`).expect(200)
      ).body as { items: (Named & { values: Named[] })[] };
      expect(types.items.find((t) => t.id === type.id)).toMatchObject({
        name: 'Translated type',
        values: [{ id: type.values[0], name: 'Red' }],
      });
    });
  });

  describe('store availability filter (locationId)', () => {
    const setStock = async (
      variantId: string,
      locationId: string,
      physicalQty: number,
      reservedQty = 0,
    ) => {
      await db
        .insert(locationStocks)
        .values({ variantId, locationId, physicalQty, reservedQty });
    };

    /** A priced active product linked to the taxon. */
    const listed = async (taxonId: string) => {
      const p = await newProduct({ price: '1000' });
      await link(p.id, [taxonId]);
      return p;
    };

    it('lists a plain variant in stock, not a sold out or fully reserved one, nor stock elsewhere', async () => {
      const tree = await newTree();
      const inStock = await listed(tree.child);
      const soldOut = await listed(tree.child);
      const reserved = await listed(tree.child);
      const elsewhere = await listed(tree.child);
      const partly = await listed(tree.child);
      await setStock(inStock.masterId, SHOP_A, 3);
      await setStock(soldOut.masterId, SHOP_A, 0);
      await setStock(reserved.masterId, SHOP_A, 4, 4);
      await setStock(elsewhere.masterId, SHOP_B, 9);
      await setStock(partly.masterId, SHOP_A, 4, 3);

      expect(
        await slugsIn(`taxonId=${tree.child}&locationId=${SHOP_A}`),
      ).toEqual([inStock.slug, partly.slug].sort());
      expect(
        await slugsIn(`taxonId=${tree.child}&locationId=${SHOP_B}`),
      ).toEqual([elsewhere.slug]);
      // Without the filter every visible product is listed.
      expect(await slugsIn(`taxonId=${tree.child}`)).toHaveLength(5);
    });

    it('lists a made_to_order kit when the components of the store cover a piece', async () => {
      const tree = await newTree();
      const rose = await newProduct({ price: '100' });
      const wrap = await newProduct({ price: '100' });
      const kit = await listed(tree.child);
      const empty = await listed(tree.child);
      for (const [product, qty] of [
        [kit, 3],
        [empty, 3],
      ] as const) {
        await admin
          .put(
            `/products/${product.id}/variants/${product.masterId}/composition`,
            {
              kitType: 'made_to_order',
              components: [
                { variantId: rose.masterId, qty },
                { variantId: wrap.masterId, qty: 1 },
              ],
            },
          )
          .expect(200);
      }
      await setStock(rose.masterId, SHOP_A, 7, 1); // 6 / 3 = 2 pieces
      await setStock(wrap.masterId, SHOP_A, 2);
      await setStock(rose.masterId, SHOP_B, 30); // no wrap in B
      await setStock(kit.masterId, SHOP_B, 99); // own leftover row is ignored

      expect(
        await slugsIn(`taxonId=${tree.child}&locationId=${SHOP_A}`),
      ).toEqual([empty.slug, kit.slug].sort());
      expect(
        await slugsIn(`taxonId=${tree.child}&locationId=${SHOP_B}`),
      ).toEqual([]);
    });

    it('matches the option filter and the stock on the same variant', async () => {
      const tree = await newTree();
      const type = await newOptionType(['Red', 'White']);
      const [red, white] = type.values;
      const split = await newProduct({ price: '500' });
      const both = await newProduct({ price: '500' });
      for (const p of [split, both]) {
        await link(p.id, [tree.child]);
        await admin
          .put(`/products/${p.id}/option-types`, { optionTypeIds: [type.id] })
          .expect(200);
      }
      const splitRed = await addVariant(split.id, [red], '500');
      const splitWhite = await addVariant(split.id, [white], '500');
      const bothRed = await addVariant(both.id, [red], '500');
      // split: red is sold out, only white is in stock
      await setStock(splitRed, SHOP_A, 0);
      await setStock(splitWhite, SHOP_A, 5);
      // both: red is in stock
      await setStock(bothRed, SHOP_A, 2);

      const base = `taxonId=${tree.child}&locationId=${SHOP_A}`;
      expect(await slugsIn(`${base}&optionValueIds=${red}`)).toEqual([
        both.slug,
      ]);
      expect(await slugsIn(`${base}&optionValueIds=${white}`)).toEqual([
        split.slug,
      ]);
      expect(await slugsIn(base)).toEqual([both.slug, split.slug].sort());
    });

    it('offers exactly the filter values that find a product', async () => {
      const tree = await newTree();
      const color = await newOptionType(['Red', 'White', 'Blue']);
      const length = await newOptionType(['50 cm', '60 cm']);
      const [red, white, blue] = color.values;
      const [cm50, cm60] = length.values;
      const name = `Tulip ${unique()}`;
      const a = await newProduct({ name });
      const b = await newProduct();
      for (const p of [a, b]) {
        await admin
          .put(`/products/${p.id}/option-types`, {
            optionTypeIds: [color.id, length.id],
          })
          .expect(200);
        await link(p.id, [tree.child]);
      }
      const redShort = await addVariant(a.id, [red, cm50], '100');
      const whiteLong = await addVariant(b.id, [white, cm60], '300');
      await addVariant(b.id, [blue, cm60]); // no price: not in the storefront
      await setStock(redShort, SHOP_A, 2);
      await setStock(whiteLong, SHOP_B, 2);
      await setStock(whiteLong, WAREHOUSE, 2);

      const mine = [red, white, blue, cm50, cm60, SHOP_A, SHOP_B, WAREHOUSE];
      const usable = async (query = '') => {
        const { body } = await get(
          `/storefront/filters?taxonId=${tree.parent}${query}`,
        ).expect(200);
        // The groups stay whatever is chosen.
        expect([...body.optionTypeIds].sort()).toEqual(
          [color.id, length.id].sort(),
        );
        const ids = idsOf([...body.optionValues, ...body.locations]);
        // Nothing of another category is offered.
        expect(ids.filter((id) => !mine.includes(id))).toEqual([]);
        return ids.sort();
      };

      expect(await usable()).toEqual(
        [red, white, cm50, cm60, SHOP_A, SHOP_B].sort(),
      );
      expect(await usable(`&optionValueIds=${red}`)).toEqual(
        [red, white, cm50, SHOP_A].sort(),
      );
      expect(await usable(`&locationId=${SHOP_B.toUpperCase()}`)).toEqual(
        [white, cm60, SHOP_A, SHOP_B].sort(),
      );
      expect(await usable(`&q=${encodeURIComponent(name)}`)).toEqual(
        [red, cm50, SHOP_A].sort(),
      );
      // Every offered value finds something, every other one nothing.
      const offered = await usable(`&optionValueIds=${red}`);
      for (const length of [cm50, cm60]) {
        const found = await slugsIn(
          `taxonId=${tree.parent}&optionValueIds=${red},${length}`,
        );
        expect(found.length > 0).toBe(offered.includes(length));
      }
      // Only unknown ids: no store has a product until they are gone.
      expect(await usable(`&optionValueIds=${randomUUID()}`)).toEqual(
        [red, white, cm50, cm60].sort(),
      );
      expect(await usable('&priceFrom=101')).toEqual(
        [white, cm60, SHOP_B].sort(),
      );

      // One more red variant of the same product is not one more product.
      await addVariant(a.id, [red, cm60], '100');
      const counts = async (query = '') => {
        const { body } = await get(
          `/storefront/filters?taxonId=${tree.parent}${query}`,
        ).expect(200);
        const listed = await slugsIn(`taxonId=${tree.parent}${query}`);
        expect(body.total).toBe(listed.length);
        return Object.fromEntries(
          [...body.optionValues, ...body.taxons, ...body.locations].map(
            (v: { id: string; products: number }) => [v.id, v.products],
          ),
        ) as Record<string, number>;
      };
      expect(await counts()).toEqual({
        [red]: 1,
        [white]: 1,
        [cm50]: 1,
        [cm60]: 2,
        [tree.parent]: 2,
        [tree.child]: 2,
        [SHOP_A]: 1,
        [SHOP_B]: 1,
      });
      expect(await counts(`&optionValueIds=${red}`)).toMatchObject({
        [red]: 1,
        [white]: 1,
        [cm60]: 1,
        [tree.child]: 1,
      });
      expect(await counts(`&locationId=${SHOP_B}`)).toMatchObject({
        [white]: 1,
        [SHOP_A]: 1,
        [SHOP_B]: 1,
      });
      const totals = async (query: string) => {
        const { body } = await get(
          `/storefront/filters?taxonId=${tree.parent}${query}`,
        ).expect(200);
        return [body.total, body.totalInAllStores];
      };
      expect(await totals('')).toEqual([2, 2]);
      expect(await totals(`&locationId=${SHOP_B}`)).toEqual([1, 2]);
      // The red ones are not in the shop, but the network has one.
      expect(
        await totals(`&locationId=${SHOP_B}&optionValueIds=${red}`),
      ).toEqual([0, 1]);

      const range = async (query = '') => {
        const { body } = await get(
          `/storefront/filters?taxonId=${tree.parent}${query}`,
        ).expect(200);
        return [body.priceMin, body.priceMax];
      };
      expect(await range()).toEqual(['100', '300']);
      expect(await range('&priceFrom=200&priceTo=250')).toEqual(['100', '300']);
      expect(await range(`&optionValueIds=${red}`)).toEqual(['100', '100']);
      expect(await range(`&locationId=${SHOP_B}`)).toEqual(['300', '300']);
      expect(await range(`&optionValueIds=${randomUUID()}`)).toEqual([
        null,
        null,
      ]);
      await get(`/storefront/filters?locationId=${WAREHOUSE}`).expect(400);
      await get(`/storefront/filters?taxonId=${randomUUID()}`).expect(400);
    });

    it('gives an empty page for a store with nothing', async () => {
      const tree = await newTree();
      await listed(tree.child);
      const { body } = await get(
        `/storefront/products?taxonId=${tree.child}&locationId=${SHOP_B}`,
      ).expect(200);
      expect(body).toEqual({ items: [], nextCursor: null });
    });

    it('is 400 for a warehouse, an archived store and an unknown id', async () => {
      for (const id of [WAREHOUSE, ARCHIVED_SHOP, randomUUID()]) {
        await get(`/storefront/products?locationId=${id}`).expect(400);
      }
      await get('/storefront/products?locationId=nope').expect(400);
    });

    it('pages with the filter', async () => {
      const tree = await newTree();
      const a = await listed(tree.child);
      const skipped = await listed(tree.child);
      const c = await listed(tree.child);
      await setStock(a.masterId, SHOP_A, 1);
      await setStock(skipped.masterId, SHOP_B, 1);
      await setStock(c.masterId, SHOP_A, 1);

      const query = `taxonId=${tree.child}&locationId=${SHOP_A}&limit=1`;
      const first = (await get(`/storefront/products?${query}`).expect(200))
        .body as Page<Card>;
      const second = (
        await get(
          `/storefront/products?${query}&cursor=${first.nextCursor}`,
        ).expect(200)
      ).body as Page<Card>;
      expect([...first.items, ...second.items].map((i) => i.slug)).toEqual([
        c.slug,
        a.slug,
      ]);
      expect(second.nextCursor).toBeNull();
    });
  });
});
