import { sql } from 'drizzle-orm';
import {
  check,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

export const supplierStatus = pgEnum('supplier_status', ['active', 'archived']);

/**
 * Companies and sole proprietors the network buys goods from. Never deleted —
 * goods receipts reference them — only archived.
 */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    name: varchar('name', { length: 200 }).notNull(),
    status: supplierStatus('status').notNull().default('active'),
    /** EDRPOU (8 digits, a company) or RNOKPP (10 digits, a sole proprietor). */
    taxId: varchar('tax_id', { length: 10 }),
    contactName: varchar('contact_name', { length: 200 }),
    phone: varchar('phone', { length: 32 }),
    email: varchar('email', { length: 254 }),
    address: varchar('address', { length: 500 }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('suppliers_name_unique').on(sql`lower(${t.name})`),
    uniqueIndex('suppliers_tax_id_unique')
      .on(t.taxId)
      .where(sql`${t.taxId} is not null`),
    check('suppliers_tax_id_format', sql`${t.taxId} ~ '^[0-9]{8}([0-9]{2})?$'`),
  ],
);

export type Supplier = typeof suppliers.$inferSelect;
export type SupplierStatus = (typeof supplierStatus.enumValues)[number];
