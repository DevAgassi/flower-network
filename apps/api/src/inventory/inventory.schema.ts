import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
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
import { locations } from '../locations/locations.schema.js';

/** Why physical stock changed (docs/modules/inventory/ledger.md). The sign of `qty` follows the type. */
export const stockMovementType = pgEnum('stock_movement_type', [
  'receipt',
  'sale_online',
  'sale_pos',
  'return',
  'write_off',
  'transfer_out',
  'transfer_in',
  'transfer_loss',
  'assembly_consume',
  'assembly_produce',
  'count_adjustment',
]);

/** The kind of business document a movement comes from. */
export const stockSourceType = pgEnum('stock_source_type', [
  'goods_receipt',
  'order',
  'stock_transfer',
  'stock_count',
  'return',
  'write_off',
  'assembly',
]);

/** Lifecycle of a reservation: open, given back, or turned into a sale. */
export const stockReservationState = pgEnum('stock_reservation_state', [
  'active',
  'released',
  'consumed',
]);

/**
 * Stock of one variant at one location: a cache derived from the ledger,
 * written only together with a `stock_movements` row (`StockLedger`).
 * Quantities are whole pieces. No soft delete: a zero row is harmless.
 */
export const locationStocks = pgTable(
  'location_stocks',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    /** Pieces at the location; changed only by movements. */
    physicalQty: integer('physical_qty').notNull().default(0),
    /** Pieces promised to unfinished orders (reservations, ORD-03). */
    reservedQty: integer('reserved_qty').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('location_stocks_location_variant_unique').on(
      t.locationId,
      t.variantId,
    ),
    index('location_stocks_variant_id_idx').on(t.variantId),
    check('location_stocks_physical_qty', sql`${t.physicalQty} >= 0`),
    check('location_stocks_reserved_qty', sql`${t.reservedQty} >= 0`),
  ],
);

/**
 * The ledger: one immutable row per change of physical stock, the source of
 * truth for `location_stocks.physical_qty` (docs/architecture.md, stock ledger). Never updated or
 * deleted.
 */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    type: stockMovementType('type').notNull(),
    /** Signed change in pieces: positive in, negative out, never 0. */
    qty: integer('qty').notNull(),
    /** `physical_qty` right after this movement. */
    qtyAfter: integer('qty_after').notNull(),
    sourceType: stockSourceType('source_type').notNull(),
    /** Id of the source document; no FK, the document feature checks it. */
    sourceId: uuid('source_id').notNull(),
    reason: varchar('reason', { length: 500 }),
    /** Staff member who caused it; null for system jobs. */
    userId: uuid('user_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('stock_movements_location_variant_idx').on(
      t.locationId,
      t.variantId,
      t.id,
    ),
    index('stock_movements_location_id_idx').on(t.locationId, t.id),
    index('stock_movements_source_idx').on(t.sourceType, t.sourceId),
    check('stock_movements_qty_after', sql`${t.qtyAfter} >= 0`),
    check(
      'stock_movements_qty_sign',
      sql`case
        when ${t.type} in ('receipt', 'return', 'transfer_in', 'assembly_produce') then ${t.qty} > 0
        when ${t.type} = 'count_adjustment' then ${t.qty} <> 0
        else ${t.qty} < 0
      end`,
    ),
  ],
);

/**
 * Pieces of one variant that entered one location by one incoming movement,
 * at one unit cost (docs/modules/inventory/batches.md). Outgoing movements take pieces from the
 * open batches of their key in FIFO order `(received_at, id)`. Written only by
 * `StockLedger`, under the `location_stocks` row lock of the same key, so
 * batches need no locks of their own. Invariant per key:
 * `sum(qty_remaining) = location_stocks.physical_qty`.
 */
export const stockBatches = pgTable(
  'stock_batches',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    /** The incoming movement that created the batch; its source is the document. */
    movementId: uuid('movement_id')
      .notNull()
      .references(() => stockMovements.id),
    /**
     * When the pieces first arrived in the network: the FIFO key and the age
     * of the flowers. A transfer keeps the sender's date.
     */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    qtyReceived: integer('qty_received').notNull(),
    qtyRemaining: integer('qty_remaining').notNull(),
    /** Minor units per piece. */
    unitCost: bigint('unit_cost', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('stock_batches_movement_id_unique').on(t.movementId),
    index('stock_batches_fifo_idx')
      .on(t.locationId, t.variantId, t.receivedAt, t.id)
      .where(sql`${t.qtyRemaining} > 0`),
    index('stock_batches_location_open_idx')
      .on(t.locationId, t.receivedAt, t.id)
      .where(sql`${t.qtyRemaining} > 0`),
    index('stock_batches_variant_id_idx').on(t.variantId),
    // Latest batch of a variant at a location, closed ones included (stock counts).
    index('stock_batches_location_variant_received_idx').on(
      t.locationId,
      t.variantId,
      t.receivedAt,
      t.id,
    ),
    check('stock_batches_qty_received', sql`${t.qtyReceived} > 0`),
    check(
      'stock_batches_qty_remaining',
      sql`${t.qtyRemaining} >= 0 and ${t.qtyRemaining} <= ${t.qtyReceived}`,
    ),
    check('stock_batches_unit_cost', sql`${t.unitCost} >= 0`),
  ],
);

/**
 * Which batches an outgoing movement took its pieces from: one row per
 * movement and batch. Immutable, like the ledger. Gives the cost of a sale
 * or write-off and the age of the flowers at that moment.
 */
export const stockBatchConsumptions = pgTable(
  'stock_batch_consumptions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    movementId: uuid('movement_id')
      .notNull()
      .references(() => stockMovements.id),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => stockBatches.id),
    /** Pieces taken from the batch, always positive. */
    qty: integer('qty').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_batch_consumptions_movement_batch_unique').on(
      t.movementId,
      t.batchId,
    ),
    index('stock_batch_consumptions_batch_id_idx').on(t.batchId),
    check('stock_batch_consumptions_qty', sql`${t.qty} > 0`),
  ],
);

export const writeOffStatus = pgEnum('write_off_status', [
  'draft',
  'posted',
  'cancelled',
]);

/** Why pieces were written off; copied to `stock_movements.reason`. */
export const writeOffReason = pgEnum('write_off_reason', [
  'wilted',
  'damaged',
  'supplier_defect',
  'lost',
  'internal_use',
  'other',
]);

/**
 * A document that removes unsellable pieces from a location's stock. A draft
 * is edited freely; posting turns it into `write_off` movements and makes it
 * immutable.
 */
export const writeOffs = pgTable(
  'write_offs',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `WO-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    status: writeOffStatus('status').notNull().default('draft'),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    /** Required when any line has the reason `other`. */
    note: text('note'),
    /** Cost of the consumed batch shares, minor units; set at posting. */
    totalCost: bigint('total_cost', { mode: 'bigint' }),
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
    uniqueIndex('write_offs_number_unique').on(t.number),
    index('write_offs_location_id_idx').on(t.locationId, t.id),
    index('write_offs_status_id_idx').on(t.status, t.id),
    check('write_offs_total_cost', sql`${t.totalCost} >= 0`),
    check(
      'write_offs_posted_fields',
      sql`(${t.status} = 'posted') = (${t.totalCost} is not null) and (${t.status} = 'posted') = (${t.postedAt} is not null) and (${t.postedAt} is null) = (${t.postedBy} is null)`,
    ),
    check(
      'write_offs_cancelled_at',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`,
    ),
  ],
);

/** One line per variant, reason and batch; `movement_id` and `cost` are set at posting. */
export const writeOffItems = pgTable(
  'write_off_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    writeOffId: uuid('write_off_id')
      .notNull()
      .references(() => writeOffs.id, { onDelete: 'cascade' }),
    /** Order of the line on the document. */
    position: integer('position').notNull(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    qty: integer('qty').notNull(),
    reason: writeOffReason('reason').notNull(),
    /** The batch the pieces come from; null = FIFO. */
    batchId: uuid('batch_id').references(() => stockBatches.id),
    movementId: uuid('movement_id').references(() => stockMovements.id),
    /** Cost of the consumed shares, minor units; set at posting. */
    cost: bigint('cost', { mode: 'bigint' }),
  },
  (t) => [
    index('write_off_items_write_off_id_idx').on(t.writeOffId, t.position),
    index('write_off_items_variant_id_idx').on(t.variantId),
    index('write_off_items_batch_id_idx').on(t.batchId),
    uniqueIndex('write_off_items_movement_id_unique').on(t.movementId),
    check('write_off_items_qty', sql`${t.qty} > 0`),
    check('write_off_items_cost', sql`${t.cost} >= 0`),
  ],
);

export const assemblyStatus = pgEnum('assembly_status', [
  'draft',
  'posted',
  'cancelled',
]);

/**
 * A document that turns component pieces into stocked kits (bouquets) at one
 * location. A draft is edited freely; posting writes `assembly_consume` and
 * `assembly_produce` movements and makes it immutable.
 */
export const assemblies = pgTable(
  'assemblies',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `AS-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    status: assemblyStatus('status').notNull().default('draft'),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    note: text('note'),
    /** Cost of the consumed component shares, minor units; set at posting. */
    totalCost: bigint('total_cost', { mode: 'bigint' }),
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
    uniqueIndex('assemblies_number_unique').on(t.number),
    index('assemblies_location_id_idx').on(t.locationId, t.id),
    index('assemblies_status_id_idx').on(t.status, t.id),
    check('assemblies_total_cost', sql`${t.totalCost} >= 0`),
    check(
      'assemblies_posted_fields',
      sql`(${t.status} = 'posted') = (${t.totalCost} is not null) and (${t.status} = 'posted') = (${t.postedAt} is not null) and (${t.postedAt} is null) = (${t.postedBy} is null)`,
    ),
    check(
      'assemblies_cancelled_at',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`,
    ),
  ],
);

/** One line per kit; `movement_id`, `unit_cost` and `cost` are set at posting. */
export const assemblyItems = pgTable(
  'assembly_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    assemblyId: uuid('assembly_id')
      .notNull()
      .references(() => assemblies.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    /** The stocked kit to assemble. */
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    /** Bouquets. */
    qty: integer('qty').notNull(),
    /** The `assembly_produce` movement. */
    movementId: uuid('movement_id').references(() => stockMovements.id),
    /** Minor units per bouquet (the produced batch's unit cost). */
    unitCost: bigint('unit_cost', { mode: 'bigint' }),
    /** Exact cost of the consumed components, minor units. */
    cost: bigint('cost', { mode: 'bigint' }),
  },
  (t) => [
    uniqueIndex('assembly_items_assembly_variant_unique').on(
      t.assemblyId,
      t.variantId,
    ),
    index('assembly_items_variant_id_idx').on(t.variantId),
    uniqueIndex('assembly_items_movement_id_unique').on(t.movementId),
    check('assembly_items_qty', sql`${t.qty} > 0`),
    check('assembly_items_unit_cost', sql`${t.unitCost} >= 0`),
    check('assembly_items_cost', sql`${t.cost} >= 0`),
  ],
);

/** The recipe snapshot consumed by an item; written only at posting. */
export const assemblyComponents = pgTable(
  'assembly_components',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    assemblyItemId: uuid('assembly_item_id')
      .notNull()
      .references(() => assemblyItems.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    /** Pieces per bouquet in the recipe at posting. */
    qtyPerKit: integer('qty_per_kit').notNull(),
    /** Total pieces consumed. */
    qty: integer('qty').notNull(),
    /** The `assembly_consume` movement. */
    movementId: uuid('movement_id')
      .notNull()
      .references(() => stockMovements.id),
    cost: bigint('cost', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    index('assembly_components_item_id_idx').on(t.assemblyItemId, t.position),
    index('assembly_components_variant_id_idx').on(t.variantId),
    uniqueIndex('assembly_components_movement_id_unique').on(t.movementId),
    check('assembly_components_qty_per_kit', sql`${t.qtyPerKit} > 0`),
    check('assembly_components_qty', sql`${t.qty} > 0`),
    check('assembly_components_cost', sql`${t.cost} >= 0`),
  ],
);

export const stockTransferStatus = pgEnum('stock_transfer_status', [
  'draft',
  'shipped',
  'received',
  'closed',
  'cancelled',
]);

/**
 * A document that moves pieces from one location to another. Shipping takes
 * them off the sender FIFO (they are then in transit, in no location's
 * stock); receiving mirrors the shipped batch shares at the receiver and books
 * a shortfall as `transfer_loss`. `received` exists only when something is
 * missing and waits for review; a complete receipt closes the transfer.
 */
export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `TR-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    status: stockTransferStatus('status').notNull().default('draft'),
    fromLocationId: uuid('from_location_id')
      .notNull()
      .references(() => locations.id),
    toLocationId: uuid('to_location_id')
      .notNull()
      .references(() => locations.id),
    note: text('note'),
    /** Cost of the pieces lost on the way, minor units; set at receiving. */
    lossCost: bigint('loss_cost', { mode: 'bigint' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    shippedBy: uuid('shipped_by').references(() => users.id),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    receivedBy: uuid('received_by').references(() => users.id),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeNote: text('close_note'),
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
    uniqueIndex('stock_transfers_number_unique').on(t.number),
    index('stock_transfers_from_location_id_idx').on(t.fromLocationId, t.id),
    index('stock_transfers_to_location_id_idx').on(t.toLocationId, t.id),
    index('stock_transfers_status_id_idx').on(t.status, t.id),
    check(
      'stock_transfers_locations',
      sql`${t.fromLocationId} <> ${t.toLocationId}`,
    ),
    check('stock_transfers_loss_cost', sql`${t.lossCost} >= 0`),
    check(
      'stock_transfers_shipped_at',
      sql`(${t.status} in ('shipped', 'received', 'closed')) = (${t.shippedAt} is not null)`,
    ),
    check(
      'stock_transfers_received_at',
      sql`(${t.status} in ('received', 'closed')) = (${t.receivedAt} is not null)`,
    ),
    check(
      'stock_transfers_closed_at',
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null)`,
    ),
    check(
      'stock_transfers_cancelled_at',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`,
    ),
    check(
      'stock_transfers_actors',
      sql`(${t.shippedAt} is null) = (${t.shippedBy} is null) and (${t.receivedAt} is null) = (${t.receivedBy} is null) and (${t.closedAt} is null) = (${t.closedBy} is null)`,
    ),
    check(
      'stock_transfers_loss_cost_set',
      sql`(${t.receivedAt} is not null) = (${t.lossCost} is not null)`,
    ),
  ],
);

/** One line per variant; the movement and `qty_received` fields are set when shipped / received. */
export const stockTransferItems = pgTable(
  'stock_transfer_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    /** Order of the line on the document. */
    position: integer('position').notNull(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    qtySent: integer('qty_sent').notNull(),
    qtyReceived: integer('qty_received'),
    /** The `transfer_out` movement at the sender; set at shipping. */
    outMovementId: uuid('out_movement_id').references(() => stockMovements.id),
    /** Cost of the pieces lost on the way, minor units; set at receiving. */
    lossCost: bigint('loss_cost', { mode: 'bigint' }),
  },
  (t) => [
    uniqueIndex('stock_transfer_items_transfer_variant_unique').on(
      t.transferId,
      t.variantId,
    ),
    index('stock_transfer_items_transfer_id_idx').on(t.transferId, t.position),
    index('stock_transfer_items_variant_id_idx').on(t.variantId),
    uniqueIndex('stock_transfer_items_out_movement_id_unique').on(
      t.outMovementId,
    ),
    check('stock_transfer_items_qty_sent', sql`${t.qtySent} > 0`),
    check(
      'stock_transfer_items_qty_received',
      sql`${t.qtyReceived} between 0 and ${t.qtySent}`,
    ),
    check('stock_transfer_items_loss_cost', sql`${t.lossCost} >= 0`),
  ],
);

export const stockCountStatus = pgEnum('stock_count_status', [
  'draft',
  'posted',
  'cancelled',
]);

/**
 * A document recording how many pieces staff counted on the shelf. Saving the
 * lines snapshots the expected quantity; posting applies the difference
 * `counted - expected` as `count_adjustment` movements, so movements made
 * between saving and posting are kept. Partial: only listed variants are touched.
 */
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** Human-readable number, shown as `SC-<n>`. */
    number: integer('number').notNull().generatedAlwaysAsIdentity(),
    status: stockCountStatus('status').notNull().default('draft'),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    note: text('note'),
    /** When the lines were last saved, i.e. when `expected_qty` was read. */
    countedAt: timestamp('counted_at', { withTimezone: true }).notNull(),
    /** Cost of the missing pieces, minor units; set at posting. */
    shortageCost: bigint('shortage_cost', { mode: 'bigint' }),
    /** Cost of the found pieces, minor units; set at posting. */
    surplusCost: bigint('surplus_cost', { mode: 'bigint' }),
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
    uniqueIndex('stock_counts_number_unique').on(t.number),
    index('stock_counts_location_id_idx').on(t.locationId, t.id),
    index('stock_counts_status_id_idx').on(t.status, t.id),
    check('stock_counts_shortage_cost', sql`${t.shortageCost} >= 0`),
    check('stock_counts_surplus_cost', sql`${t.surplusCost} >= 0`),
    check(
      'stock_counts_posted_fields',
      sql`(${t.status} = 'posted') = (${t.shortageCost} is not null) and (${t.status} = 'posted') = (${t.surplusCost} is not null) and (${t.status} = 'posted') = (${t.postedAt} is not null) and (${t.postedAt} is null) = (${t.postedBy} is null)`,
    ),
    check(
      'stock_counts_cancelled_at',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`,
    ),
  ],
);

/** One line per variant; `movement_id` and `cost` are set at posting. */
export const stockCountItems = pgTable(
  'stock_count_items',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    countId: uuid('count_id')
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    /** Order of the line on the document. */
    position: integer('position').notNull(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    /** `physical_qty` at the location when the lines were saved. */
    expectedQty: integer('expected_qty').notNull(),
    countedQty: integer('counted_qty').notNull(),
    reason: varchar('reason', { length: 500 }),
    /** The `count_adjustment` movement; null for an equal line and in a draft. */
    movementId: uuid('movement_id').references(() => stockMovements.id),
    /** Cost of the missing or found pieces, minor units; set at posting. */
    cost: bigint('cost', { mode: 'bigint' }),
  },
  (t) => [
    uniqueIndex('stock_count_items_count_variant_unique').on(
      t.countId,
      t.variantId,
    ),
    index('stock_count_items_count_id_idx').on(t.countId, t.position),
    index('stock_count_items_variant_id_idx').on(t.variantId),
    uniqueIndex('stock_count_items_movement_id_unique').on(t.movementId),
    check('stock_count_items_expected_qty', sql`${t.expectedQty} >= 0`),
    check('stock_count_items_counted_qty', sql`${t.countedQty} >= 0`),
    check('stock_count_items_cost', sql`${t.cost} >= 0`),
  ],
);

export type LocationStock = typeof locationStocks.$inferSelect;
export type StockMovement = typeof stockMovements.$inferSelect;
export type StockMovementType = (typeof stockMovementType.enumValues)[number];
export type StockSourceType = (typeof stockSourceType.enumValues)[number];
export type StockBatch = typeof stockBatches.$inferSelect;
export type Assembly = typeof assemblies.$inferSelect;
export type AssemblyItem = typeof assemblyItems.$inferSelect;
export type AssemblyComponent = typeof assemblyComponents.$inferSelect;
export type AssemblyStatus = (typeof assemblyStatus.enumValues)[number];
export type WriteOff = typeof writeOffs.$inferSelect;
export type WriteOffItem = typeof writeOffItems.$inferSelect;
export type WriteOffStatus = (typeof writeOffStatus.enumValues)[number];
export type WriteOffReason = (typeof writeOffReason.enumValues)[number];
export type StockTransfer = typeof stockTransfers.$inferSelect;
export type StockTransferItem = typeof stockTransferItems.$inferSelect;
export type StockTransferStatus =
  (typeof stockTransferStatus.enumValues)[number];
export type StockCount = typeof stockCounts.$inferSelect;
export type StockCountItem = typeof stockCountItems.$inferSelect;
export type StockCountStatus = (typeof stockCountStatus.enumValues)[number];

/**
 * Pieces of a stock variant promised to a document line (ORD-03): still in
 * `location_stocks.physical_qty`, no longer for sale (`reserved_qty`). Written
 * only by `StockReservations`, together with `reserved_qty`. `variant_id` is
 * the stock variant (a component for a made-to-order kit). `source_id` and
 * `source_line_id` have no foreign keys: the document feature owns them.
 */
export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    qty: integer('qty').notNull(),
    sourceType: stockSourceType('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    sourceLineId: uuid('source_line_id').notNull(),
    state: stockReservationState('state').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Null exactly while the reservation is active. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    index('stock_reservations_source_idx').on(t.sourceType, t.sourceId),
    index('stock_reservations_active_idx')
      .on(t.locationId, t.variantId)
      .where(sql`${t.state} = 'active'`),
    check('stock_reservations_qty', sql`${t.qty} > 0`),
    check(
      'stock_reservations_closed',
      sql`(${t.state} = 'active') = (${t.closedAt} is null)`,
    ),
  ],
);

export type StockReservation = typeof stockReservations.$inferSelect;

/**
 * Outcome of a ledger reconciliation run (INV-08): `clean` — every check
 * holds; `mismatch` — at least one check found rows; `failed` — the run did
 * not finish (timeout, lost connection).
 */
export const stockReconciliationStatus = pgEnum('stock_reconciliation_status', [
  'clean',
  'mismatch',
  'failed',
]);

/** Result of one check of a reconciliation run. */
export interface StockReconciliationCheck {
  name: string;
  violations: number;
  /** Up to five rows that break the check: ids and quantities only. */
  samples: Record<string, unknown>[];
}

/**
 * One run of the nightly ledger reconciliation (INV-08): which checks ran,
 * how many rows broke each, and examples. Written by
 * `LedgerReconciliation` only; never updated. One row a night, kept forever.
 */
export const stockReconciliations = pgTable('stock_reconciliations', {
  id: uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7()),
  status: stockReconciliationStatus('status').notNull(),
  checks: jsonb('checks')
    .$type<StockReconciliationCheck[]>()
    .notNull()
    .default([]),
  /** Why a `failed` run stopped; null otherwise. */
  error: varchar('error', { length: 1000 }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
});

export type StockReconciliation = typeof stockReconciliations.$inferSelect;
