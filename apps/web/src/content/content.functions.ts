import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { type ProductCard, listProducts } from '#/catalog/catalog.functions';
import { getServerEnv } from '#/env.server';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { PRODUCT_ROW_SIZE } from '#/sections/product-row';
import type { ContentSection } from './content-section';
import { firstPhoto, sectionsOf, shownTaxons } from './page-sections.server';

// Server functions of the content pages (CNT-01).

export interface ContentPage {
  slug: string;
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  /** Address of the photo for social networks. */
  image: string | null;
  sections: ContentSection[];
  /** Language of the content; null for the default version. */
  locale: string | null;
  /** Languages with a version of their own. */
  locales: string[];
}

/** An address staff can give a page; for any other one the API is not asked. */
const SLUG = /^[a-z0-9-]{1,200}$/;
/** The token of a preview link; anything else is an unknown address. */
const PREVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const localeInput = z.string().max(35);

/** A live content page with everything its sections show; null when there is none. */
export const getContentPage = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput, slug: z.string() }))
  .handler(async ({ data: { locale, slug } }): Promise<ContentPage | null> => {
    if (!SLUG.test(slug)) return null;
    const { data: page, response } = await visitorApi().GET(
      '/storefront/pages/{slug}',
      { params: { path: { slug }, query: { locale } } },
    );
    if (response.status === 404) return null;
    if (!page) throw apiFailure('/storefront/pages/{slug}', response.status);
    return withSections(page, locale);
  });

/** The draft behind a preview link (CNT-02); null when the link has expired. */
export const getPagePreview = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput, token: z.string() }))
  .handler(async ({ data: { locale, token } }): Promise<ContentPage | null> => {
    setResponseHeader('Cache-Control', 'private, no-store');
    if (!PREVIEW_TOKEN.test(token)) return null;
    const { data: page, response } = await visitorApi().GET(
      '/storefront/preview',
      {
        params: { header: { 'X-Preview-Token': token }, query: { locale } },
      },
    );
    if (response.status === 404) return null;
    if (!page) throw apiFailure('/storefront/preview', response.status);
    return withSections(page, locale);
  });

/** The page with ready props of its sections and the products of its rows. */
async function withSections(
  page: ApiSchemas['StorefrontContentPage'],
  locale: string,
): Promise<ContentPage> {
  const { blocks, updatedAt: _, ...rest } = page;
  const products = await Promise.all(
    shownTaxons(blocks).map(
      async (taxonId): Promise<[string, ProductCard[]]> => {
        try {
          const { items } = await listProducts({
            data: { locale, taxonId, limit: PRODUCT_ROW_SIZE },
          });
          return [taxonId, items];
        } catch {
          // The text of the page matters more than a row of products.
          return [taxonId, []];
        }
      },
    ),
  );
  return {
    ...rest,
    image: firstPhoto(blocks),
    sections: sectionsOf(
      blocks,
      { locale, locales: getServerEnv().LOCALES },
      new Map(products),
    ),
  };
}
