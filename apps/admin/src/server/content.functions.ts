import type { ApiSchemas } from '@flower/api-client';
import { pickDefaultLocale } from '@flower/i18n';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  CONTENT_KINDS,
  LIMITS,
  PAGE_TEMPLATES,
  type PageContent,
} from '#/content/blocks';
import { getServerEnv } from '#/env.server';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { contentFailure, type Failure, mediaFailure } from './failure';
import { getNetworkSettings } from './network-settings';

// Server functions of the content pages (CNT-02). Every write returns the
// whole page as the API has it after the write.

export type ContentPage = ApiSchemas['ContentPage'];
export type ContentPageSummary = ApiSchemas['ContentPageSummary'];
export type ContentMedia = ApiSchemas['ContentMedia'];
type Saved = { ok: true; page: ContentPage } | Failure;

// Validators mirror apps/api/src/content/content.contract.ts.
const idSchema = z.uuid();
const localeSchema = z.string().min(1).max(35);
const versionSchema = z.number().int().min(1);
const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** The API checks the content in full; here only that it is an object. */
const contentSchema = z.custom<PageContent>(
  (value) => typeof value === 'object' && value !== null,
);

export interface ContentLanguages {
  /** Language of the default version. */
  main: string;
  /** Languages that can have a version of their own. */
  others: string[];
}

/** The languages a page can be written in. */
export const getContentLanguages = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async (): Promise<ContentLanguages> => {
    const env = getServerEnv();
    const { defaultLocale } = await getNetworkSettings();
    const main = pickDefaultLocale(
      defaultLocale,
      env.LOCALES,
      env.DEFAULT_LOCALE,
    );
    return { main, others: env.LOCALES.filter((locale) => locale !== main) };
  });

export const listContentPages = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({ kind: z.enum(CONTENT_KINDS), cursor: idSchema.optional() }),
  )
  .handler(async ({ context, data: query }) => {
    const { data, response } = await context.api.GET('/content/pages', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** Null when the page does not exist. */
export const getContentPage = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<ContentPage | null> => {
    const { data, response } = await context.api.GET('/content/pages/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createContentPage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      kind: z.enum(CONTENT_KINDS),
      /** Required for an article. */
      rubricId: idSchema.optional(),
      slug: slugSchema,
      title: z.string().trim().min(1).max(LIMITS.title),
      template: z.enum(PAGE_TEMPLATES).optional(),
    }),
  )
  .handler(async ({ context, data: body }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST('/content/pages', {
      body,
    });
    if (!data) return contentFailure(response, error);
    return { ok: true, page: data };
  });

const linksSchema = z.array(idSchema).max(LIMITS.links);

/** Changes the address, the place in the footer, the rubric or the links: what is not a part of the draft. */
export const updateContentPage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      slug: slugSchema.optional(),
      footerPosition: z
        .number()
        .int()
        .min(1)
        .max(LIMITS.footerPosition)
        .nullish(),
      rubricId: idSchema.optional(),
      tagIds: linksSchema.optional(),
      taxonIds: linksSchema.optional(),
      productIds: linksSchema.optional(),
    }),
  )
  .handler(async ({ context, data: { id, ...body } }): Promise<Saved> => {
    const { data, error, response } = await context.api.PATCH(
      '/content/pages/{id}',
      { params: { path: { id } }, body },
    );
    if (!data) return contentFailure(response, error);
    return { ok: true, page: data };
  });

export const deleteContentPage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.DELETE(
        '/content/pages/{id}',
        { params: { path: { id } } },
      );
      if (!response.ok) return contentFailure(response, error);
      return { ok: true };
    },
  );

/** Saves the default version, or that of a language. */
export const saveContentDraft = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      locale: localeSchema.nullable(),
      version: versionSchema,
      content: contentSchema,
    }),
  )
  .handler(
    async ({ context, data: { id, locale, ...body } }): Promise<Saved> => {
      const { data, error, response } =
        locale === null
          ? await context.api.PUT('/content/pages/{id}/draft', {
              params: { path: { id } },
              body,
            })
          : await context.api.PUT('/content/pages/{id}/draft/{locale}', {
              params: { path: { id, locale } },
              body,
            });
      if (!data) return contentFailure(response, error);
      return { ok: true, page: data };
    },
  );

export const deleteContentVersion = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({ id: idSchema, locale: localeSchema, version: versionSchema }),
  )
  .handler(
    async ({ context, data: { id, locale, version } }): Promise<Saved> => {
      const { data, error, response } = await context.api.DELETE(
        '/content/pages/{id}/draft/{locale}',
        { params: { path: { id, locale }, query: { version } } },
      );
      if (!data) return contentFailure(response, error);
      return { ok: true, page: data };
    },
  );

/** Publishes now, or at `publishAt`. */
export const publishContentPage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      version: versionSchema,
      publishAt: z.iso.datetime().optional(),
    }),
  )
  .handler(async ({ context, data: { id, ...body } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/content/pages/{id}/publish',
      { params: { path: { id } }, body },
    );
    if (!data) return contentFailure(response, error);
    return { ok: true, page: data };
  });

export const unpublishContentPage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.POST(
      '/content/pages/{id}/unpublish',
      { params: { path: { id } } },
    );
    if (!data) return contentFailure(response, error);
    return { ok: true, page: data };
  });

export const cancelContentSchedule = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Saved> => {
    const { data, error, response } = await context.api.DELETE(
      '/content/pages/{id}/schedule',
      { params: { path: { id } } },
    );
    if (!data) return contentFailure(response, error);
    return { ok: true, page: data };
  });

/** A link that shows the saved draft on the storefront. */
export const previewContentPage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, locale: localeSchema }))
  .handler(
    async ({
      context,
      data: { id, locale },
    }): Promise<{ ok: true; url: string } | Failure> => {
      const { data, error, response } = await context.api.POST(
        '/content/pages/{id}/preview',
        { params: { path: { id } }, body: { locale } },
      );
      if (!data) return contentFailure(response, error);
      return { ok: true, url: data.url };
    },
  );

/** The input is a `FormData` (id, file), forwarded to the API as multipart like a product photo. */
export const uploadContentPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator((data: FormData) => {
    if (!(data instanceof FormData)) throw new Error('Expected FormData');
    return z
      .object({ id: idSchema, file: z.instanceof(File) })
      .parse({ id: data.get('id'), file: data.get('file') });
  })
  .handler(
    async ({
      context,
      data: { id, file },
    }): Promise<{ ok: true; media: ContentMedia } | Failure> => {
      const { data, error, response } = await context.api.POST(
        '/content/pages/{id}/media',
        {
          params: { path: { id } },
          // The generated type has the file as a string; the serializer builds
          // the real multipart body.
          body: { file: '' },
          bodySerializer: () => {
            const form = new FormData();
            form.set('file', file, file.name);
            return form;
          },
        },
      );
      if (!data) return mediaFailure(response, error);
      return { ok: true, media: data };
    },
  );

export const deleteContentPhoto = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema, mediaId: idSchema }))
  .handler(
    async ({
      context,
      data: { id, mediaId },
    }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.DELETE(
        '/content/pages/{id}/media/{mediaId}',
        { params: { path: { id, mediaId } } },
      );
      // 404: someone deleted it already, which is what was asked for.
      if (!response.ok && response.status !== 404) {
        return contentFailure(response, error);
      }
      return { ok: true };
    },
  );
