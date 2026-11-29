import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type Supplier = ApiSchemas['Supplier'];
export type SupplierPage = { items: Supplier[]; nextCursor: string | null };

// Validators mirror apps/api/src/procurement/procurement.contract.ts and openapi/contact.contract.ts.
const idSchema = z.uuid();
const nameSchema = z.string().trim().min(1).max(200);
const taxIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{8}([0-9]{2})?$/);
const contactNameSchema = z.string().trim().min(1).max(200);
const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{5,31}$/);
const emailSchema = z.string().trim().max(254).pipe(z.email());
const addressSchema = z.string().trim().min(1).max(500);
const noteSchema = z.string().trim().min(1).max(2000);
const statusSchema = z.enum(['active', 'archived']);

export const listSuppliers = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      q: z.string().trim().min(1).max(100).optional(),
      includeArchived: z.boolean(),
      cursor: idSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { q, includeArchived, cursor },
    }): Promise<SupplierPage> => {
      const { data, response } = await context.api.GET('/suppliers', {
        params: {
          query: {
            q,
            cursor,
            includeArchived: includeArchived ? 'true' : 'false',
          },
        },
      });
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

/** One supplier, or null when the API answers 404. */
export const getSupplier = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Supplier | null> => {
    const { data, response } = await context.api.GET('/suppliers/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createSupplier = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: nameSchema,
      taxId: taxIdSchema.optional(),
      contactName: contactNameSchema.optional(),
      phone: phoneSchema.optional(),
      email: emailSchema.optional(),
      address: addressSchema.optional(),
      note: noteSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; supplier: Supplier } | Failure> => {
      const { data, response } = await context.api.POST('/suppliers', {
        body,
      });
      if (!data) return failure(response, 'supplierTaken');
      return { ok: true, supplier: data };
    },
  );

/** Only the given fields change; `null` clears an optional one. Archive and restore are a change of `status`. */
export const updateSupplier = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      status: statusSchema.optional(),
      taxId: taxIdSchema.nullable().optional(),
      contactName: contactNameSchema.nullable().optional(),
      phone: phoneSchema.nullable().optional(),
      email: emailSchema.nullable().optional(),
      address: addressSchema.nullable().optional(),
      note: noteSchema.nullable().optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; supplier: Supplier } | Failure> => {
      const { data, response } = await context.api.PATCH('/suppliers/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'supplierTaken');
      return { ok: true, supplier: data };
    },
  );
