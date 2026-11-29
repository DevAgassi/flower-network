import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { productVariants } from '../catalog/catalog.schema.js';
import { users } from '../identity/identity.schema.js';
import { stockMovements } from '../inventory/inventory.schema.js';
import { locations } from '../locations/locations.schema.js';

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

export const goodsReceiptStatus = pgEnum('goods_receipt_status', [
  'draft',
  'posted',
  'cancelled',
]);

/**
 * Goods received from a supplier at a location. A draft is edited freely;
 * posting turns it into stock movements and batches and makes it immutable.
 */
export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `GR-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    status: goodsReceiptStatus('status').notNull().default('draft'),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    /** The supplier's own invoice or waybill number. */
    supplierDocument: varchar('supplier_document', { length: 100 }),
    /** When the goods arrived; the FIFO key of the batches. */
    receivedAt: timestamp('received_at', { withTimezone: true }),
    note: text('note'),
    /** Sum of `qty * unit_cost` of the lines, minor units. */
    totalCost: bigint('total_cost', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    postedBy: uuid('posted_by').references(() => users.id),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('goods_receipts_number_unique').on(t.number),
    index('goods_receipts_location_id_idx').on(t.locationId, t.id),
    index('goods_receipts_supplier_id_idx').on(t.supplierId, t.id),
    index('goods_receipts_status_id_idx').on(t.status, t.id),
    check('goods_receipts_total_cost', sql`${t.totalCost} >= 0`),
    check(
      'goods_receipts_posted_fields',
      sql`(${t.status} = 'posted') = (${t.postedAt} is not null) and (${t.postedAt} is null) = (${t.postedBy} is null)`,
    ),
    check(
      'goods_receipts_cancelled_at',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`,
    ),
  ],
);

/** One line per variant; `movement_id` is set when the receipt is posted. */
export const goodsReceiptItems = pgTable(
  'goods_receipt_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: 'cascade' }),
    /** Order of the line on the document. */
    position: integer('position').notNull(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    qty: integer('qty').notNull(),
    /** Minor units per piece. */
    unitCost: bigint('unit_cost', { mode: 'bigint' }).notNull(),
    movementId: uuid('movement_id').references(() => stockMovements.id),
  },
  (t) => [
    uniqueIndex('goods_receipt_items_receipt_variant_unique').on(
      t.receiptId,
      t.variantId,
    ),
    uniqueIndex('goods_receipt_items_movement_id_unique').on(t.movementId),
    check('goods_receipt_items_qty', sql`${t.qty} > 0`),
    check('goods_receipt_items_unit_cost', sql`${t.unitCost} >= 0`),
  ],
);

export type GoodsReceipt = typeof goodsReceipts.$inferSelect;
export type GoodsReceiptItem = typeof goodsReceiptItems.$inferSelect;
export type GoodsReceiptStatus = (typeof goodsReceiptStatus.enumValues)[number];
