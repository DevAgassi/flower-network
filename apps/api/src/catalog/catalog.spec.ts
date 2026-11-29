import { toPage } from '../openapi/pagination.contract.js';
import { MAX_MONEY_INPUT } from '../openapi/money.contract.js';
import {
  createProductRequestSchema,
  createVariantRequestSchema,
  listProductsQuerySchema,
  updateVariantRequestSchema,
} from './catalog.contract.js';
import type { ProductVariant } from './catalog.schema.js';
import { sellableVariants } from './catalog.service.js';

const variant = (id: string, isMaster = false) =>
  ({ id, isMaster }) as ProductVariant;

describe('sellableVariants', () => {
  it('sells the master of a simple product', () => {
    expect(sellableVariants([variant('m', true)]).map((v) => v.id)).toEqual([
      'm',
    ]);
  });

  it('sells only the option variants when there are any', () => {
    const variants = [variant('m', true), variant('a'), variant('b')];

    expect(sellableVariants(variants).map((v) => v.id)).toEqual(['a', 'b']);
  });
});

describe('toPage', () => {
  const rows = [{ id: 'c' }, { id: 'b' }, { id: 'a' }];

  it('uses the extra row only to tell that another page exists', () => {
    expect(toPage(rows, 2)).toEqual({
      items: [{ id: 'c' }, { id: 'b' }],
      nextCursor: 'b',
    });
  });

  it('has no next cursor on the last page', () => {
    expect(toPage(rows, 3).nextCursor).toBeNull();
  });
});

describe('catalog contract', () => {
  const product = {
    name: 'Ecuador rose',
    slug: 'ecuador-rose',
    sku: 'rose-ecu-60',
  };

  it('stores SKUs uppercase and starts products as drafts', () => {
    expect(createProductRequestSchema.parse(product)).toMatchObject({
      sku: 'ROSE-ECU-60',
      status: 'draft',
    });
  });

  it.each(['Ecuador-Rose', 'ecuador--rose', '-rose', 'троянда', 'rose_ecu'])(
    'rejects the slug %s',
    (slug) => {
      expect(
        createProductRequestSchema.safeParse({ ...product, slug }).success,
      ).toBe(false);
    },
  );

  it.each(['-ROSE', 'ROSE 60', 'РОЗА', ''])('rejects the SKU "%s"', (sku) => {
    expect(
      createProductRequestSchema.safeParse({ ...product, sku }).success,
    ).toBe(false);
  });

  it('reads limit from the query string with a default and a maximum', () => {
    expect(listProductsQuerySchema.parse({}).limit).toBe(50);
    expect(listProductsQuerySchema.parse({ limit: '10' }).limit).toBe(10);
    expect(listProductsQuerySchema.safeParse({ limit: '201' }).success).toBe(
      false,
    );
  });
});

describe('price input', () => {
  const product = { name: 'Rose', slug: 'rose', sku: 'ROSE' };
  const accepted = ['1', '12500', MAX_MONEY_INPUT.toString()];
  const rejected = ['0', '-1', '1.5', 'abc', (MAX_MONEY_INPUT + 1n).toString()];

  it.each(accepted)('accepts %s when creating a product', (price) => {
    expect(createProductRequestSchema.parse({ ...product, price }).price).toBe(
      BigInt(price),
    );
  });

  it.each(rejected)('rejects %s when creating a product', (price) => {
    expect(
      createProductRequestSchema.safeParse({ ...product, price }).success,
    ).toBe(false);
  });

  it.each(accepted)('accepts %s on a new variant', (price) => {
    expect(
      createVariantRequestSchema.parse({ sku: 'ROSE-1', price }).price,
    ).toBe(BigInt(price));
  });

  it.each(rejected)('rejects %s on a new variant', (price) => {
    expect(
      createVariantRequestSchema.safeParse({ sku: 'ROSE-1', price }).success,
    ).toBe(false);
  });

  it('makes the price optional when creating', () => {
    expect(createProductRequestSchema.parse(product).price).toBeUndefined();
    expect(
      createVariantRequestSchema.parse({ sku: 'ROSE-1' }).price,
    ).toBeUndefined();
  });

  it('accepts null on update to remove the price', () => {
    expect(updateVariantRequestSchema.parse({ price: null }).price).toBeNull();
    expect(updateVariantRequestSchema.parse({ price: '7' }).price).toBe(7n);
    expect(updateVariantRequestSchema.safeParse({}).success).toBe(false);
  });

  it.each(rejected)('rejects %s on update', (price) => {
    expect(updateVariantRequestSchema.safeParse({ price }).success).toBe(false);
  });
});
