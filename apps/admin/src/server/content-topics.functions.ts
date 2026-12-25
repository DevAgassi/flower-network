import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { LIMITS } from '#/content/blocks';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { contentFailure, type Failure } from './failure';

// Server functions of the rubrics and tags of articles (CNT-04).

export type ContentTopic = ApiSchemas['ContentTopic'];
export type TopicKind = ContentTopic['kind'];

// Validators mirror apps/api/src/content/articles.contract.ts.
const nameSchema = z.string().trim().min(1).max(LIMITS.topicName);
const positionSchema = z.number().int().min(0).max(10_000);

/** Every rubric and tag; each kind in its order. */
export const listContentTopics = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<ContentTopic[]> => {
    const { data, response } = await context.api.GET('/content/topics');
    if (data) return data.items;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export const createContentTopic = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      kind: z.enum(['rubric', 'tag']),
      slug: z
        .string()
        .trim()
        .max(LIMITS.slug)
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
      name: nameSchema,
      position: positionSchema,
    }),
  )
  .handler(async ({ context, data: body }): Promise<{ ok: true } | Failure> => {
    const { error, response } = await context.api.POST('/content/topics', {
      body,
    });
    if (!response.ok) return contentFailure(response, error);
    return { ok: true };
  });

export const updateContentTopic = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      name: nameSchema,
      position: positionSchema,
      /** Name by language; null deletes the translation. */
      translations: z.record(
        z.string().min(1).max(35),
        z.object({ name: nameSchema }).nullable(),
      ),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.PATCH(
        '/content/topics/{id}',
        { params: { path: { id } }, body },
      );
      if (!response.ok) return contentFailure(response, error);
      return { ok: true };
    },
  );

export const deleteContentTopic = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.DELETE(
        '/content/topics/{id}',
        { params: { path: { id } } },
      );
      // 404: someone deleted it already, which is what was asked for.
      if (!response.ok && response.status !== 404) {
        return contentFailure(response, error);
      }
      return { ok: true };
    },
  );
