import type { ApiSchemas } from '@flower/api-client';
import { currencyFractionDigits } from '@flower/i18n';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { moneyFormatter } from '#/i18n/money.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import { LISTING_SORTS } from './catalog-paths';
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
/** A variant next to its line in the cart or an order: name, options, photo, page. */
export type VariantCard = ApiSchemas['StorefrontVariantCard'];
export type StoreOption = ApiSchemas['StorefrontLocation'];
export type UsableFilters = ApiSchemas['StorefrontFilters'] & {
  /** `priceMin` and `priceMax` formatted; null when there is no product. */
  priceMinText: string | null;
  priceMaxText: string | null;
  /** The chosen price range formatted; null for an open end. */
  chosenFromText: string | null;
  chosenToText: string | null;
};
/** Pieces of one variant by store id (absent means none), and the network's clock. */
export type VariantStock = { clock: NetworkClock; qty: Record<string, number> };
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

const filtersInput = localeInput.extend({
  /** The category of the page; `categories` are the ticks of the panel. */
  taxonId: z.uuid().optional(),
  categories: z.string().max(800).optional(),
  options: z.string().max(800).optional(),
  q: z.string().max(100).optional(),
  store: z.uuid().optional(),
  from: z.number().int().positive().optional(),
  to: z.number().int().positive().optional(),
});

/** The filters as the API takes them: prices in minor units of the network currency. */
async function filterQuery(data: z.output<typeof filtersInput>) {
  const { from, to } = data;
  const digits =
    from || to
      ? currencyFractionDigits((await getNetworkSettings()).currency)
      : 0;
  const minor = (price: number | undefined) =>
    price ? String(price * 10 ** digits) : undefined;
  return {
    locale: data.locale,
    taxonId: data.taxonId,
    taxonIds: data.categories,
    optionValueIds: data.options,
    q: data.q,
    locationId: data.store,
    priceFrom: minor(from),
    priceTo: minor(to),
  };
}

/**
 * Filter values that still find a product. Null when the API does not answer:
 * the products matter more, so the panel then offers every value.
 */
export const getUsableFilters = createServerFn({ method: 'GET' })
  .validator(filtersInput)
  .handler(async ({ data }): Promise<UsableFilters | null> => {
    try {
      const query = await filterQuery(data);
      const { data: body } = await api().GET('/storefront/filters', {
        params: { query },
      });
      if (!body) return null;
      const money = await moneyFormatter(data.locale);
      const format = (price: string | null | undefined) =>
        price ? money(price) : null;
      return {
        ...body,
        priceMinText: format(body.priceMin),
        priceMaxText: format(body.priceMax),
        chosenFromText: format(query.priceFrom),
        chosenToText: format(query.priceTo),
      };
    } catch {
      return null;
    }
  });

export const listProducts = createServerFn({ method: 'GET' })
  .validator(
    filtersInput.extend({
      limit: z.number().int().min(1).max(200),
      cursor: z.string().max(60).optional(),
      sort: z.enum(LISTING_SORTS).optional(),
    }),
  )
  .handler(async ({ data }): Promise<ProductPage> => {
    const { data: body, response } = await api().GET('/storefront/products', {
      params: {
        query: {
          ...(await filterQuery(data)),
          limit: data.limit,
          cursor: data.cursor,
          sort: data.sort,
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

/** The API answers for this many variants at once (`MAX_AVAILABILITY_VARIANTS`). */
const AVAILABILITY_PAGE = 50;

/**
 * Which of the variants some store can sell now, for the structured data of
 * the product page (STF-12); null when that cannot be read, because the page
 * is complete without it.
 */
export const getVariantsInStock = createServerFn({ method: 'GET' })
  .validator(z.object({ variantIds: z.array(z.uuid()).max(500) }))
  .handler(async ({ data: { variantIds } }): Promise<string[] | null> => {
    const pages = Array.from(
      { length: Math.ceil(variantIds.length / AVAILABILITY_PAGE) },
      (_, i) =>
        variantIds.slice(i * AVAILABILITY_PAGE, (i + 1) * AVAILABILITY_PAGE),
    );
    try {
      const answers = await Promise.all(
        pages.map((page) =>
          api().GET('/availability', {
            params: { query: { variantIds: page.join(',') } },
          }),
        ),
      );
      if (answers.some(({ data }) => !data)) return null;
      return answers.flatMap(({ data }) =>
        (data?.items ?? [])
          .filter((item) => item.locations.length > 0)
          .map((item) => item.variantId),
      );
    } catch {
      return null;
    }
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
export const getNetworkClock = createServerFn({ method: 'GET' }).handler(() =>
  networkClock(),
);

async function networkClock(): Promise<NetworkClock> {
  const { timeZone } = await getNetworkSettings();
  return clockIn(new Date(), timeZone);
}

/**
 * Pieces of the variant each store can sell now, read by the client after
 * hydration, with the clock that tells whether a store is still open today.
 */
export const getVariantStock = createServerFn({ method: 'GET' })
  .validator(z.object({ variantId: z.uuid() }))
  .handler(async ({ data }): Promise<VariantStock> => {
    const [{ data: body, response }, clock] = await Promise.all([
      api().GET('/availability', {
        params: { query: { variantIds: data.variantId } },
      }),
      networkClock(),
    ]);
    if (!body) throw apiFailure('/availability', response.status);
    const rows = body.items[0]?.locations ?? [];
    return {
      clock,
      qty: Object.fromEntries(
        rows.map((row) => [row.locationId, row.availableQty]),
      ),
    };
  });
