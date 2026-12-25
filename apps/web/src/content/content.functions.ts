import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { CONTENT_SLUG, withSections } from './content-page.server';
import type { ContentPage } from './content-section';

// Server functions of the content pages (CNT-01).

/** The token of a preview link; anything else is an unknown address. */
const PREVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const localeInput = z.string().max(35);

/** A live content page with everything its sections show; null when there is none. */
export const getContentPage = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput, slug: z.string() }))
  .handler(async ({ data: { locale, slug } }): Promise<ContentPage | null> => {
    if (!CONTENT_SLUG.test(slug)) return null;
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

export type FooterContent = ApiSchemas['StorefrontFooter'];

/**
 * The content pages linked in the footer and the sections of the site that
 * have something to show (the blog, CNT-04). The footer is on every page, so
 * when this cannot be loaded the pages open without the links.
 */
export const getFooter = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeInput }))
  .handler(async ({ data: { locale } }): Promise<FooterContent> => {
    const nothing = { items: [], sections: [] };
    try {
      const { data } = await visitorApi().GET('/storefront/footer', {
        params: { query: { locale } },
      });
      return data ?? nothing;
    } catch {
      return nothing;
    }
  });
