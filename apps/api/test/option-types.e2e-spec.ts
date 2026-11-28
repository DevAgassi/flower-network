// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  optionTypes,
  optionValues,
  productOptionTypes,
  products,
  productVariants,
  variantOptionValues,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';

/** Every slug made here starts with the run's tag: easy cleanup. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface OptionValue {
  id: string;
  optionTypeId: string;
  slug: string;
}
interface OptionType {
  id: string;
  slug: string;
  values: OptionValue[];
}
interface Variant {
  id: string;
  isMaster: boolean;
  optionValueIds: string[];
}
interface Product {
  id: string;
  optionTypeIds: string[];
  variants: Variant[];
}

describe('Catalog: option types and values (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const as = (role: StaffRole) => {
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${tokens[role]}`);
    const server = () => request(app.getHttpServer());
    return {
      get: (url: string) => auth(server().get(url)),
      post: (url: string, body: object) => auth(server().post(url)).send(body),
      patch: (url: string, body: object) =>
        auth(server().patch(url)).send(body),
      put: (url: string, body: object) => auth(server().put(url)).send(body),
      delete: (url: string) => auth(server().delete(url)),
    };
  };

  const newType = async (): Promise<OptionType> => {
    const slug = unique();
    const { body } = await as('admin')
      .post('/option-types', { name: `Type ${slug}`, slug })
      .expect(201);
    return body as OptionType;
  };
  const newValue = async (typeId: string): Promise<OptionValue> => {
    const slug = unique();
    const { body } = await as('admin')
      .post(`/option-types/${typeId}/values`, { name: slug, slug })
      .expect(201);
    return body as OptionValue;
  };
  const newProduct = async (): Promise<string> => {
    const slug = unique();
    const { body } = await as('admin')
      .post('/products', { name: slug, slug, sku: slug.toUpperCase() })
      .expect(201);
    return (body as { id: string }).id;
  };
  const getProduct = async (id: string): Promise<Product> =>
    (await as('florist').get(`/products/${id}`).expect(200)).body as Product;
  const setTypes = (productId: string, optionTypeIds: string[]) =>
    as('admin').put(`/products/${productId}/option-types`, { optionTypeIds });
  const addVariant = (productId: string, optionValueIds?: string[]) => {
    const sku = unique().toUpperCase();
    return as('admin').post(`/products/${productId}/variants`, {
      sku,
      optionValueIds,
    });
  };
  const listTypes = async (): Promise<OptionType[]> =>
    (await as('florist').get('/option-types').expect(200)).body as OptionType[];

  /** A product with Length (50/60/70) and Color (red/white) as its option types. */
  const lengthAndColor = async () => {
    const length = await newType();
    const color = await newType();
    const [l50, l60, l70] = [
      await newValue(length.id),
      await newValue(length.id),
      await newValue(length.id),
    ];
    const [red, white] = [await newValue(color.id), await newValue(color.id)];
    const productId = await newProduct();
    await setTypes(productId, [length.id, color.id]).expect(200);
    return { length, color, l50, l60, l70, red, white, productId };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    for (const role of ['admin', 'florist'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-opt-${role}-${randomUUID()}@example.com`,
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
    const ourProducts = (
      await db
        .select({ id: products.id })
        .from(products)
        .where(like(products.slug, `${TAG}%`))
    ).map((p) => p.id);
    const ourTypes = (
      await db
        .select({ id: optionTypes.id })
        .from(optionTypes)
        .where(like(optionTypes.slug, `${TAG}%`))
    ).map((t) => t.id);
    if (ourProducts.length) {
      const variantIds = (
        await db
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, ourProducts))
      ).map((v) => v.id);
      if (variantIds.length) {
        await db
          .delete(variantOptionValues)
          .where(inArray(variantOptionValues.variantId, variantIds));
      }
      await db
        .delete(productOptionTypes)
        .where(inArray(productOptionTypes.productId, ourProducts));
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ourProducts));
      await db.delete(products).where(inArray(products.id, ourProducts));
    }
    if (ourTypes.length) {
      await db
        .delete(optionValues)
        .where(inArray(optionValues.optionTypeId, ourTypes));
      await db.delete(optionTypes).where(inArray(optionTypes.id, ourTypes));
    }
    await app.close();
  });

  it('creates Length with values and gives a product three variants, one per value', async () => {
    const length = await newType();
    const [l50, l60, l70] = [
      await newValue(length.id),
      await newValue(length.id),
      await newValue(length.id),
    ];
    const productId = await newProduct();

    const { body } = await setTypes(productId, [length.id]).expect(200);
    expect((body as Product).optionTypeIds).toEqual([length.id]);

    for (const value of [l50, l60, l70]) {
      const created = await addVariant(productId, [value.id]).expect(201);
      expect((created.body as Variant).optionValueIds).toEqual([value.id]);
    }

    const product = await getProduct(productId);
    expect(product.variants).toHaveLength(4);
    const master = product.variants.find((v) => v.isMaster);
    expect(master?.optionValueIds).toEqual([]);
    expect(
      product.variants
        .filter((v) => !v.isMaster)
        .flatMap((v) => v.optionValueIds)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([l50.id, l60.id, l70.id].sort((a, b) => a.localeCompare(b)));
  });

  it('lists types and values by position, then id, without deleted ones', async () => {
    const type = await newType();
    const second = await as('admin')
      .post(`/option-types/${type.id}/values`, {
        name: 'B',
        slug: unique(),
        position: 2,
      })
      .expect(201);
    const first = await as('admin')
      .post(`/option-types/${type.id}/values`, {
        name: 'A',
        slug: unique(),
        position: 1,
      })
      .expect(201);

    const listed = (await listTypes()).find((t) => t.id === type.id);
    expect(listed?.values.map((v) => v.id)).toEqual([
      (first.body as OptionValue).id,
      (second.body as OptionValue).id,
    ]);
  });

  it('rejects a variant without a value of every type, with two values of one type, or with a foreign value', async () => {
    const { l50, l60, red, productId } = await lengthAndColor();
    const other = await newType();
    const foreign = await newValue(other.id);

    await addVariant(productId).expect(400);
    await addVariant(productId, [l50.id]).expect(400);
    await addVariant(productId, [l50.id, l60.id]).expect(400);
    await addVariant(productId, [l50.id, red.id, foreign.id]).expect(400);
    await addVariant(productId, [l50.id, foreign.id]).expect(400);
    await addVariant(productId, [l50.id, l50.id]).expect(400);
    await addVariant(productId, [l50.id, randomUUID()]).expect(400);

    expect((await getProduct(productId)).variants).toHaveLength(1);
  });

  it('keeps the master without options', async () => {
    const { l50, red, productId } = await lengthAndColor();
    const master = (await getProduct(productId)).variants[0];

    await as('admin')
      .patch(`/products/${productId}/variants/${master.id}`, {
        optionValueIds: [l50.id, red.id],
      })
      .expect(400);
    await as('admin')
      .patch(`/products/${productId}/variants/${master.id}`, { position: 3 })
      .expect(200);
    expect((await getProduct(productId)).variants[0].optionValueIds).toEqual(
      [],
    );
  });

  it('answers 409 for a second variant with the same combination', async () => {
    const { l50, l60, red, white, productId } = await lengthAndColor();
    await addVariant(productId, [l50.id, red.id]).expect(201);

    await addVariant(productId, [red.id, l50.id]).expect(409);
    await addVariant(productId, [l50.id, white.id]).expect(201);
    await addVariant(productId, [l60.id, red.id]).expect(201);
  });

  it('answers 409 to exactly one of two racing requests with the same combination', async () => {
    const { l60, white, productId } = await lengthAndColor();

    const results = await Promise.all([
      addVariant(productId, [l60.id, white.id]),
      addVariant(productId, [l60.id, white.id]),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    const product = await getProduct(productId);
    expect(product.variants.filter((v) => !v.isMaster)).toHaveLength(1);
  });

  it('replaces the combination on update and keeps it unique', async () => {
    const { l50, l60, red, white, productId } = await lengthAndColor();
    const a = (await addVariant(productId, [l50.id, red.id]).expect(201))
      .body as Variant;
    await addVariant(productId, [l60.id, white.id]).expect(201);

    await as('admin')
      .patch(`/products/${productId}/variants/${a.id}`, {
        optionValueIds: [l60.id, white.id],
      })
      .expect(409);
    // Its own combination is not a collision.
    await as('admin')
      .patch(`/products/${productId}/variants/${a.id}`, {
        optionValueIds: [l50.id, red.id],
        position: 5,
      })
      .expect(200);
    const changed = await as('admin')
      .patch(`/products/${productId}/variants/${a.id}`, {
        optionValueIds: [l50.id, white.id],
      })
      .expect(200);
    expect((changed.body as Variant).optionValueIds).toEqual([
      l50.id,
      white.id,
    ]);
    await as('admin')
      .patch(`/products/${productId}/variants/${a.id}`, {
        optionValueIds: [l50.id],
      })
      .expect(400);
  });

  it('returns option values in the order of the product option types', async () => {
    const { length, color, l60, red, productId } = await lengthAndColor();
    const created = await addVariant(productId, [red.id, l60.id]).expect(201);
    expect((created.body as Variant).optionValueIds).toEqual([l60.id, red.id]);

    await setTypes(productId, [color.id, length.id]).expect(200);
    const product = await getProduct(productId);
    expect(product.optionTypeIds).toEqual([color.id, length.id]);
    expect(product.variants.at(-1)?.optionValueIds).toEqual([red.id, l60.id]);
  });

  it('rejects duplicate and unknown option types for a product', async () => {
    const type = await newType();
    const productId = await newProduct();

    await setTypes(productId, [type.id, type.id]).expect(400);
    await setTypes(productId, [randomUUID()]).expect(400);
    await setTypes(randomUUID(), [type.id]).expect(404);
    await setTypes(productId, [type.id]).expect(200);
    await setTypes(productId, []).expect(200);
    expect((await getProduct(productId)).optionTypeIds).toEqual([]);
  });

  it('refuses to add an option type to a product with variants', async () => {
    const { length, l50, productId } = await lengthAndColor();
    await addVariant(productId, [l50.id, (await newValueFor(productId)).id]);
    const extra = await newType();

    await setTypes(productId, [length.id, extra.id]).expect(409);
    // Removing is fine; adding along with the removal is not.
    await setTypes(productId, [extra.id]).expect(409);
  });

  /** A value of the product's second option type. */
  async function newValueFor(productId: string): Promise<OptionValue> {
    const { optionTypeIds } = await getProduct(productId);
    return newValue(optionTypeIds[1]);
  }

  it('removes an option type and strips its values from the variants', async () => {
    const { length, l50, l60, red, white, productId } = await lengthAndColor();
    await addVariant(productId, [l50.id, red.id]).expect(201);
    await addVariant(productId, [l60.id, white.id]).expect(201);

    const { body } = await setTypes(productId, [length.id]).expect(200);

    const product = body as Product;
    expect(product.optionTypeIds).toEqual([length.id]);
    expect(
      product.variants
        .filter((v) => !v.isMaster)
        .flatMap((v) => v.optionValueIds)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([l50.id, l60.id].sort((a, b) => a.localeCompare(b)));
  });

  it('answers 409 when removing an option type would make two variants equal', async () => {
    const { length, l50, red, white, productId } = await lengthAndColor();
    await addVariant(productId, [l50.id, red.id]).expect(201);
    await addVariant(productId, [l50.id, white.id]).expect(201);

    await setTypes(productId, [length.id]).expect(409);

    const product = await getProduct(productId);
    expect(product.optionTypeIds).toHaveLength(2);
    expect(
      product.variants.filter((v) => !v.isMaster).map((v) => v.optionValueIds),
    ).toHaveLength(2);
    expect(
      product.variants
        .filter((v) => !v.isMaster)
        .every((v) => v.optionValueIds.length === 2),
    ).toBe(true);
  });

  it('removes all option types: variants keep their SKUs and lose their values', async () => {
    const { l50, l60, red, productId } = await lengthAndColor();
    await addVariant(productId, [l50.id, red.id]).expect(201);
    await addVariant(productId, [l60.id, red.id]).expect(201);

    await setTypes(productId, []).expect(200);

    const product = await getProduct(productId);
    expect(product.optionTypeIds).toEqual([]);
    const options = product.variants.filter((v) => !v.isMaster);
    expect(options).toHaveLength(2);
    expect(options.every((v) => v.optionValueIds.length === 0)).toBe(true);
  });

  it('refuses to delete a value used by a variant or a type used by a product, and deletes unused ones', async () => {
    const { length, l50, l60, red, productId } = await lengthAndColor();
    const variant = (await addVariant(productId, [l50.id, red.id]).expect(201))
      .body as Variant;

    await as('admin').delete(`/option-values/${l50.id}`).expect(409);
    await as('admin').delete(`/option-types/${length.id}`).expect(409);

    await as('admin').delete(`/option-values/${l60.id}`).expect(204);
    await as('admin').delete(`/option-values/${l60.id}`).expect(404);
    const listed = (await listTypes()).find((t) => t.id === length.id);
    expect(listed?.values.map((v) => v.id)).not.toContain(l60.id);
    // A deleted value cannot be used any more.
    await addVariant(productId, [l60.id, red.id]).expect(400);

    // Once the variant is deleted its value is free to go.
    await as('admin')
      .delete(`/products/${productId}/variants/${variant.id}`)
      .expect(204);
    await as('admin').delete(`/option-values/${l50.id}`).expect(204);

    // Once the product stops using the type it can go, with its values.
    await setTypes(productId, []).expect(200);
    await as('admin').delete(`/option-types/${length.id}`).expect(204);
    expect((await listTypes()).map((t) => t.id)).not.toContain(length.id);
    await as('admin')
      .post(`/option-types/${length.id}/values`, { name: 'x', slug: unique() })
      .expect(404);
  });

  it('returns 409 for a taken slug and 404 for unknown rows', async () => {
    const type = await newType();
    const value = await newValue(type.id);
    const otherType = await newType();

    await as('admin')
      .post('/option-types', { name: 'Again', slug: type.slug })
      .expect(409);
    await as('admin')
      .patch(`/option-types/${otherType.id}`, { slug: type.slug })
      .expect(409);
    await as('admin')
      .post(`/option-types/${type.id}/values`, {
        name: 'Again',
        slug: value.slug,
      })
      .expect(409);
    // The same value slug is fine in another type.
    await as('admin')
      .post(`/option-types/${otherType.id}/values`, {
        name: 'Same',
        slug: value.slug,
      })
      .expect(201);
    await as('admin')
      .patch(`/option-values/${value.id}`, { name: 'Renamed', position: 4 })
      .expect(200);
    await as('admin')
      .patch(`/option-values/${randomUUID()}`, { name: 'x' })
      .expect(404);
    await as('admin').patch(`/option-types/${type.id}`, {}).expect(400);
    await as('admin').delete(`/option-types/${randomUUID()}`).expect(404);
  });

  it('lets a florist read but not change option types', async () => {
    const type = await newType();
    const value = await newValue(type.id);
    const productId = await newProduct();

    await as('florist').get('/option-types').expect(200);
    await as('florist')
      .post('/option-types', { name: 'No', slug: unique() })
      .expect(403);
    await as('florist')
      .patch(`/option-types/${type.id}`, { name: 'No' })
      .expect(403);
    await as('florist').delete(`/option-types/${type.id}`).expect(403);
    await as('florist')
      .post(`/option-types/${type.id}/values`, { name: 'No', slug: unique() })
      .expect(403);
    await as('florist')
      .patch(`/option-values/${value.id}`, { name: 'No' })
      .expect(403);
    await as('florist').delete(`/option-values/${value.id}`).expect(403);
    await as('florist')
      .put(`/products/${productId}/option-types`, { optionTypeIds: [type.id] })
      .expect(403);
  });

  it('frees a combination once the variant using it is deleted', async () => {
    const { l50, red, productId } = await lengthAndColor();
    const first = (await addVariant(productId, [l50.id, red.id]).expect(201))
      .body as Variant;
    await addVariant(productId, [l50.id, red.id]).expect(409);

    await as('admin')
      .delete(`/products/${productId}/variants/${first.id}`)
      .expect(204);

    await addVariant(productId, [l50.id, red.id]).expect(201);
  });

  it('lets a new option type reuse the slug of a deleted one', async () => {
    const type = await newType();
    await as('admin').delete(`/option-types/${type.id}`).expect(204);

    await as('admin')
      .post('/option-types', { name: 'Reborn', slug: type.slug })
      .expect(201);
  });

  it('lets a new value reuse the slug of a deleted value in the same type', async () => {
    const type = await newType();
    const value = await newValue(type.id);
    await as('admin').delete(`/option-values/${value.id}`).expect(204);

    await as('admin')
      .post(`/option-types/${type.id}/values`, {
        name: 'Reborn',
        slug: value.slug,
      })
      .expect(201);
  });

  it('adds an option type after the non-master variants are deleted', async () => {
    const { length, color, l50, red, productId } = await lengthAndColor();
    const variant = (await addVariant(productId, [l50.id, red.id]).expect(201))
      .body as Variant;
    const extra = await newType();
    const types = [length.id, color.id, extra.id];

    await setTypes(productId, types).expect(409);
    await as('admin')
      .delete(`/products/${productId}/variants/${variant.id}`)
      .expect(204);

    const { body } = await setTypes(productId, types).expect(200);
    expect((body as Product).optionTypeIds).toEqual(types);
  });

  it('deletes an option type used only by a soft-deleted product', async () => {
    const type = await newType();
    const productId = await newProduct();
    await setTypes(productId, [type.id]).expect(200);
    await as('admin').delete(`/option-types/${type.id}`).expect(409);

    await as('admin').delete(`/products/${productId}`).expect(204);

    await as('admin').delete(`/option-types/${type.id}`).expect(204);
  });

  it('answers 404 for option types and variants of a soft-deleted product', async () => {
    const { length, productId } = await lengthAndColor();
    await as('admin').delete(`/products/${productId}`).expect(204);

    await setTypes(productId, [length.id]).expect(404);
    await addVariant(productId).expect(404);
  });

  it('never leaves a live variant on a deleted value when deleting races with adding', async () => {
    const type = await newType();
    const productId = await newProduct();
    await setTypes(productId, [type.id]).expect(200);

    for (let i = 0; i < 5; i++) {
      const value = await newValue(type.id);
      const [removed, added] = await Promise.all([
        as('admin').delete(`/option-values/${value.id}`),
        addVariant(productId, [value.id]),
      ]);

      const outcome = `${removed.status}/${added.status}`;
      expect(['204/400', '409/201']).toContain(outcome);
    }

    const liveValueIds = new Set(
      (await listTypes())
        .find((t) => t.id === type.id)
        ?.values.map((v) => v.id),
    );
    const used = (await getProduct(productId)).variants.flatMap(
      (v) => v.optionValueIds,
    );
    for (const id of used) expect(liveValueIds.has(id)).toBe(true);
  });

  it('refuses to list option types without a session', async () => {
    await request(app.getHttpServer()).get('/option-types').expect(401);
  });
});
