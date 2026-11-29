import { z } from 'zod';
import { emailSchema, phoneSchema } from '../openapi/contact.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { supplierStatus } from './procurement.schema.js';

export const supplierStatusSchema = z.enum(supplierStatus.enumValues).meta({
  id: 'SupplierStatus',
  description:
    'Archived suppliers are kept for history and cannot get new receipts',
});

const name = z.string().trim().min(1).max(200);
const taxId = z
  .string()
  .trim()
  .regex(/^[0-9]{8}([0-9]{2})?$/, '8 digits (EDRPOU) or 10 digits (RNOKPP)')
  .meta({ example: '12345678' });
const contactName = z.string().trim().min(1).max(200);
const address = z.string().trim().min(1).max(500);
const note = z.string().trim().min(1).max(2000);

export const supplierSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    status: supplierStatusSchema,
    taxId: z.string().nullable(),
    contactName: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Supplier' });

export const supplierPageSchema = pageSchema(supplierSchema, 'SupplierPage');

export const listSuppliersQuerySchema = z.object({
  ...paginationQuery,
  q: z.string().trim().min(1).max(100).optional().meta({
    description: 'Search in supplier names and tax ids',
  }),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .meta({ description: 'Also return archived suppliers (default false)' }),
});

export const supplierIdSchema = z.uuid();

export const createSupplierRequestSchema = z
  .object({
    name,
    taxId: taxId.optional(),
    contactName: contactName.optional(),
    phone: phoneSchema.optional(),
    email: emailSchema.optional(),
    address: address.optional(),
    note: note.optional(),
  })
  .meta({ id: 'CreateSupplierRequest' });

export const updateSupplierRequestSchema = z
  .object({
    name,
    status: supplierStatusSchema,
    taxId: taxId.nullable(),
    contactName: contactName.nullable(),
    phone: phoneSchema.nullable(),
    email: emailSchema.nullable(),
    address: address.nullable(),
    note: note.nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateSupplierRequest' });

export type SupplierDto = z.infer<typeof supplierSchema>;
export type SupplierPageDto = z.infer<typeof supplierPageSchema>;
export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;
export type CreateSupplierRequest = z.infer<typeof createSupplierRequestSchema>;
export type UpdateSupplierRequest = z.infer<typeof updateSupplierRequestSchema>;
