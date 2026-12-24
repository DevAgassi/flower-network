import type { ApiSchemas } from '@flower/api-client';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { moneyFormatter } from '#/i18n/money.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import { type NetworkClock, clockIn } from './store-hours';

// Server functions over the public storefront API (STF-01): the API address
// stays on the server. Content is read in the page's URL locale.
//
// Prices arrive already formatted (`*Text`): Node and the browser ship
// different CLDR data (`uk` UAH is "₴" in one and "грн" in the other), so
// text formatted on both sides breaks hydration. Formatting only here keeps
// SSR and client navigation identical.

export type Taxonomy = ApiSchemas['StorefrontTaxonomy'];
export type OptionType = ApiSchemas['StorefrontOptionType'];
export type ProductCard = ApiSchemas['StorefrontProductCard'] & {
  /** `priceMin` formatted in the page locale and network currency. */
  priceMinText: string;
};
export type StoreOption = ApiSchemas['StorefrontLocation'];
/** A store with the pieces of one variant it can sell now. */
export type StoreStock = { store: StoreOption; availableQty: number };
export type ProductPage = { items: ProductCard[]; nextCursor: string | null };
type ApiProduct = ApiSchemas['StorefrontProduct'];
export type Product = Omit<ApiProduct, 'variants'> & {
  variants: (ApiProduct['variants'][number] & { priceText: string })[];
};

const api = () => visitorApi();

const localeInput = z.object({ locale: z.string().max(35) });

export const getTaxonomies = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<Taxonomy[]> => {
    const { data: body, response } = await api().GET('/storefront/taxonomies', {
      params: { query: { locale: data.locale } },
    });
    if (!body) throw apiFailure('/storefront/taxonomies', response.status);
    return body.items;
  });

export const getOptionTypes = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<OptionType[]> => {
    const { data: body, response } = await api().GET(
      '/storefront/option-types',
      { params: { query: { locale: data.locale } } },
    );
    if (!body) throw apiFailure('/storefront/option-types', response.status);
    return body.items;
  });

export const listProducts = createServerFn({ method: 'GET' })
  .validator(
    localeInput.extend({
      limit: z.number().int().min(1).max(200),
      taxonId: z.uuid().optional(),
      options: z.string().max(800).optional(),
      q: z.string().max(100).optional(),
      cursor: z.uuid().optional(),
      store: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }): Promise<ProductPage> => {
    const { data: body, response } = await api().GET('/storefront/products', {
      params: {
        query: {
          locale: data.locale,
          limit: data.limit,
          taxonId: data.taxonId,
          optionValueIds: data.options,
          q: data.q,
          cursor: data.cursor,
          locationId: data.store,
        },
      },
    });
    if (!body) throw apiFailure('/storefront/products', response.status);
    const format = await moneyFormatter(data.locale);
    return {
      nextCursor: body.nextCursor,
      items: body.items.map((item) => ({
        ...item,
        priceMinText: format(item.priceMin),
      })),
    };
  });

/** One product by slug; null when the storefront does not show it. */
export const getProduct = createServerFn({ method: 'GET' })
  .validator(localeInput.extend({ slug: z.string().min(1).max(200) }))
  .handler(async ({ data }): Promise<Product | null> => {
    const { data: body, response } = await api().GET(
      '/storefront/products/{slug}',
      {
        params: {
          path: { slug: data.slug },
          query: { locale: data.locale },
        },
      },
    );
    if (response.status === 404) return null;
    if (!body) throw apiFailure('/storefront/products/{slug}', response.status);
    const format = await moneyFormatter(data.locale);
    return {
      ...body,
      variants: body.variants.map((v) => ({
        ...v,
        priceText: format(v.price),
      })),
    };
  });

/**
 * Active stores in the page locale, for the listing's store select. Unlike
 * the cart's `getStoreLocations` it sets no private headers, so catalog
 * pages stay cacheable.
 */
export const getActiveStores = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<StoreOption[]> => {
    const { data: body, response } = await api().GET('/storefront/locations', {
      params: { query: { locale: data.locale } },
    });
    if (!body) throw apiFailure('/storefront/locations', response.status);
    return body.items;
  });

/**
 * The clock of the network, for "open today until…". It comes from the
 * server because the visitor's clock and time zone may be others.
 */
export const getNetworkClock = createServerFn({ method: 'GET' }).handler(
  async (): Promise<NetworkClock> => {
    const { timeZone } = await getNetworkSettings();
    return clockIn(new Date(), timeZone);
  },
);

/**
 * Stores that can sell the variant now, with quantities (fresh stock, read by
 * the client after hydration). Store names come in the page locale.
 */
export const getVariantStock = createServerFn({ method: 'GET' })
  .validator(localeInput.extend({ variantId: z.uuid() }))
  .handler(async ({ data }): Promise<StoreStock[]> => {
    const [availability, stores] = await Promise.all([
      api().GET('/availability', {
        params: { query: { variantIds: data.variantId } },
      }),
      api().GET('/storefront/locations', {
        params: { query: { locale: data.locale } },
      }),
    ]);
    if (!availability.data) {
      throw apiFailure('/availability', availability.response.status);
    }
    if (!stores.data) {
      throw apiFailure('/storefront/locations', stores.response.status);
    }
    const byStore = new Map(stores.data.items.map((s) => [s.id, s]));
    const rows = availability.data.items[0]?.locations ?? [];
    return rows.flatMap((row) => {
      const store = byStore.get(row.locationId);
      return store ? [{ store, availableQty: row.availableQty }] : [];
    });
  });
