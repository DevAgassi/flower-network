import { type ApiSchemas, createApiClient } from '@flower/api-client';
import { exactLocale, formatMoney } from '@flower/i18n';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { getServerEnv } from '#/env.server';
import { getNetworkSettings } from '#/i18n/network-settings';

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
export type ProductPage = { items: ProductCard[]; nextCursor: string | null };
type ApiProduct = ApiSchemas['StorefrontProduct'];
export type Product = Omit<ApiProduct, 'variants'> & {
  variants: (ApiProduct['variants'][number] & { priceText: string })[];
};

const api = () => createApiClient(getServerEnv().API_URL);

function failed(path: string, status: number): Error {
  return new Error(`API ${path} responded ${status}`);
}

const localeInput = z.object({ locale: z.string().max(35) });

/** Formats minor units in the locale (one of LOCALES, else the default) and the network currency. */
async function moneyFormatter(
  locale: string,
): Promise<(amount: string) => string> {
  const env = getServerEnv();
  const tag = exactLocale(locale, env.LOCALES) ?? env.DEFAULT_LOCALE;
  const { currency } = await getNetworkSettings();
  return (amount) => formatMoney(amount, currency, tag);
}

export const getTaxonomies = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<Taxonomy[]> => {
    const { data: body, response } = await api().GET('/storefront/taxonomies', {
      params: { query: { locale: data.locale } },
    });
    if (!body) throw failed('/storefront/taxonomies', response.status);
    return body.items;
  });

export const getOptionTypes = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<OptionType[]> => {
    const { data: body, response } = await api().GET(
      '/storefront/option-types',
      { params: { query: { locale: data.locale } } },
    );
    if (!body) throw failed('/storefront/option-types', response.status);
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
        },
      },
    });
    if (!body) throw failed('/storefront/products', response.status);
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
    if (!body) throw failed('/storefront/products/{slug}', response.status);
    const format = await moneyFormatter(data.locale);
    return {
      ...body,
      variants: body.variants.map((v) => ({
        ...v,
        priceText: format(v.price),
      })),
    };
  });
