import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type OptionType = ApiSchemas['OptionType'];
export type OptionValue = ApiSchemas['OptionValue'];

// Validators mirror apps/api/src/catalog/catalog.contract.ts.
const idSchema = z.uuid();
const nameSchema = z.string().trim().min(1).max(100);
const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const positionSchema = z.number().int().min(0).max(10_000);

/** Every option type with its values, by position. */
export const listOptionTypes = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<OptionType[]> => {
    const { data, response } = await context.api.GET('/option-types');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export const createOptionType = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({ name: nameSchema, slug: slugSchema, position: positionSchema }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; optionType: OptionType } | Failure> => {
      const { data, response } = await context.api.POST('/option-types', {
        body,
      });
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, optionType: data };
    },
  );

export const updateOptionType = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      slug: slugSchema.optional(),
      position: positionSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; optionType: OptionType } | Failure> => {
      const { data, response } = await context.api.PATCH('/option-types/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, optionType: data };
    },
  );

export const deleteOptionType = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE('/option-types/{id}', {
        params: { path: { id } },
      });
      if (!response.ok) return failure(response, 'optionInUse');
      return { ok: true };
    },
  );

export const createOptionValue = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      optionTypeId: idSchema,
      name: nameSchema,
      slug: slugSchema,
      position: positionSchema,
    }),
  )
  .handler(
    async ({
      context,
      data: { optionTypeId, ...body },
    }): Promise<{ ok: true; optionValue: OptionValue } | Failure> => {
      const { data, response } = await context.api.POST(
        '/option-types/{id}/values',
        { params: { path: { id: optionTypeId } }, body },
      );
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, optionValue: data };
    },
  );

export const updateOptionValue = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      slug: slugSchema.optional(),
      position: positionSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; optionValue: OptionValue } | Failure> => {
      const { data, response } = await context.api.PATCH(
        '/option-values/{id}',
        {
          params: { path: { id } },
          body,
        },
      );
      if (!data) return failure(response, 'slugTaken');
      return { ok: true, optionValue: data };
    },
  );

export const deleteOptionValue = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<{ ok: true } | Failure> => {
      const { response } = await context.api.DELETE('/option-values/{id}', {
        params: { path: { id } },
      });
      if (!response.ok) return failure(response, 'optionInUse');
      return { ok: true };
    },
  );
