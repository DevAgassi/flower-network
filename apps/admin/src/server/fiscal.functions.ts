import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';

export type FiscalDocument = ApiSchemas['FiscalDocument'];
export type FiscalDocumentDetail = ApiSchemas['FiscalDocumentDetail'];
export type FiscalDocumentKind = ApiSchemas['FiscalDocumentKind'];
export type FiscalDocumentState = ApiSchemas['FiscalDocumentState'];
export type FiscalRegister = ApiSchemas['FiscalRegister'];
export type FiscalDocumentPage = {
  items: FiscalDocument[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/fiscal/fiscal.contract.ts.
const idSchema = z.uuid();

export const listFiscalDocuments = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema.optional(),
      cashShiftId: idSchema.optional(),
      onlineShiftId: idSchema.optional(),
      register: z.enum(['counter', 'online']).optional(),
      orderId: idSchema.optional(),
      state: z.enum(['pending', 'registered', 'failed']).optional(),
      kind: z
        .enum([
          'shift_open',
          'sale',
          'return',
          'cash_in',
          'cash_out',
          'shift_close',
        ])
        .optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<FiscalDocumentPage> => {
    const { data, response } = await context.api.GET('/fiscal/documents', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One fiscal document with its lines, or null when the API answers 404. */
export const getFiscalDocument = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<FiscalDocumentDetail | null> => {
      const { data, response } = await context.api.GET(
        '/fiscal/documents/{id}',
        { params: { path: { id } } },
      );
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );
