import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { LIMITS } from '#/content/blocks';
import type { HolidayRule } from '#/content/holiday-rule';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { contentFailure, type Failure } from './failure';

// Server functions of the holiday calendar (CNT-05).

export type Holiday = ApiSchemas['Holiday'];
export type HolidayList = ApiSchemas['HolidayList'];

// Validators mirror apps/api/src/content/holidays.contract.ts.
const idSchema = z.uuid();
const nameSchema = z.string().trim().min(1).max(LIMITS.holidayName);
const descriptionSchema = z.string().trim().max(LIMITS.holidayDescription);

/** The API checks the rule in full; here only that it is an object. */
const ruleSchema = z.custom<HolidayRule>(
  (value) => typeof value === 'object' && value !== null,
);

const fields = {
  name: nameSchema,
  description: descriptionSchema.nullable(),
  rule: ruleSchema,
  taxonId: idSchema.nullable(),
  articleId: idSchema.nullable(),
  shown: z.boolean(),
};

export const listHolidays = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<HolidayList> => {
    const { data, response } = await context.api.GET('/content/holidays');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export interface ArticleChoice {
  id: string;
  title: string;
  /** Visitors can open it now. */
  live: boolean;
}

/** Every article a holiday can lead to, drafts too. */
export const listArticleChoices = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<ArticleChoice[]> => {
    const choices: ArticleChoice[] = [];
    let cursor: string | undefined;
    do {
      const { data, response } = await context.api.GET('/content/pages', {
        params: { query: { kind: 'article', limit: 100, cursor } },
      });
      if (!data) {
        onUnauthorized(response);
        throw new Error(`API responded ${response.status}`);
      }
      for (const { id, title, live } of data.items) {
        choices.push({ id, title, live: live !== null });
      }
      cursor = data.nextCursor ?? undefined;
    } while (cursor);
    return choices;
  });

/** Adds the entries of the ready list that the calendar does not have. */
export const importHolidays = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .handler(
    async ({ context }): Promise<{ ok: true; added: number } | Failure> => {
      const { data, error, response } = await context.api.POST(
        '/content/holidays/import',
      );
      if (!data) return contentFailure(response, error);
      return { ok: true, added: data.added };
    },
  );

export const createHoliday = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object(fields))
  .handler(async ({ context, data: body }): Promise<{ ok: true } | Failure> => {
    const { error, response } = await context.api.POST('/content/holidays', {
      body,
    });
    if (!response.ok) return contentFailure(response, error);
    return { ok: true };
  });

export const updateHoliday = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z
      .object({
        ...fields,
        /** Texts by language; null deletes the translation. */
        translations: z.record(
          z.string().min(1).max(35),
          z
            .object({
              name: nameSchema.nullable(),
              description: descriptionSchema.nullable(),
            })
            .nullable(),
        ),
      })
      .partial()
      .extend({ id: idSchema }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.PATCH(
        '/content/holidays/{id}',
        { params: { path: { id } }, body },
      );
      if (!response.ok) return contentFailure(response, error);
      return { ok: true };
    },
  );

export const deleteHoliday = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { error, response } = await context.api.DELETE(
        '/content/holidays/{id}',
        { params: { path: { id } } },
      );
      // 404: someone deleted it already, which is what was asked for.
      if (!response.ok && response.status !== 404) {
        return contentFailure(response, error);
      }
      return { ok: true };
    },
  );
