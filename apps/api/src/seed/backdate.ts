import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '../database/database.module.js';
import type { StockMovement } from '../inventory/inventory.schema.js';

/** Documents whose service calls the seed moves back to a simulated time. */
const DOCUMENT_TABLES = {
  goods_receipt: 'goods_receipts',
  write_off: 'write_offs',
  assembly: 'assemblies',
  stock_count: 'stock_counts',
  stock_transfer: 'stock_transfers',
} as const;

export type SeedDocumentType = keyof typeof DOCUMENT_TABLES;

/** Timestamp columns of the document tables that a step may set. */
export type DocumentTimestamp =
  | 'created_at'
  | 'updated_at'
  | 'posted_at'
  | 'cancelled_at'
  | 'counted_at'
  | 'shipped_at'
  | 'received_at'
  | 'closed_at';

export interface BackdatedStep {
  type: SeedDocumentType;
  id: string;
  /** Simulated business time of the step. */
  at: Date;
  /** Document columns the step wrote; `updated_at` is always included. */
  columns: readonly DocumentTimestamp[];
  /**
   * Movement types the step wrote: their movements, the batches they created
   * and the consumptions they made move to `at`. Empty for steps that move no
   * stock (drafts, cancellations, closing a received transfer).
   */
  movementTypes?: readonly StockMovement['type'][];
}

/**
 * Moves the timestamps written by one service call (a "step") back to the
 * simulated business time. Services stamp `now()`; the seed runs the history
 * in chronological order and calls this right after each step.
 *
 * Rows are found by keys only (document id, the `(source_type, source_id)`
 * index of movements, `movement_id` of batches and consumptions), never by
 * comparing timestamps, so clock skew between Node and PostgreSQL cannot
 * leave a row behind, and the cost does not grow with the size of the ledger.
 *
 * A batch created by the step gets `received_at = least(received_at, at)`:
 * a receipt already carries its date, a `transfer_in` batch keeps the age of
 * the batch it mirrors (FIFO across locations), and only batches stamped with
 * the real time (positive count adjustments) move to `at`. Batches the step
 * consumed get `updated_at = at`, the time of their last change.
 *
 * Movement order is kept: the ledger orders by id (UUIDv7 of the real insert
 * time), and steps run in simulated order.
 */
export async function backdateStep(
  db: Database,
  step: BackdatedStep,
): Promise<void> {
  const table = sql.identifier(DOCUMENT_TABLES[step.type]);
  const columns = new Set<DocumentTimestamp>([...step.columns, 'updated_at']);
  const assignments = sql.join(
    [...columns].map((c) => sql`${sql.identifier(c)} = ${step.at}`),
    sql`, `,
  );
  const statements: SQL[] = [
    sql`update ${table} set ${assignments} where id = ${step.id}`,
  ];
  if (step.movementTypes?.length) {
    statements.push(
      moveMovements(step.type, step.id, step.movementTypes, step.at),
    );
  }
  await db.transaction(async (tx) => {
    for (const statement of statements) await tx.execute(statement);
  });
}

/**
 * Moves the movements of one source and their batches and consumptions to
 * `at`, found by `(source_type, source_id)` and movement type.
 */
function moveMovements(
  sourceType: string,
  sourceId: string,
  movementTypes: readonly StockMovement['type'][],
  at: Date,
): SQL {
  const types = sql.join(
    movementTypes.map((t) => sql`${t}`),
    sql`, `,
  );
  // One statement: data-modifying CTEs share a snapshot, so a batch both
  // created and consumed by the step must be updated only once.
  return sql`
    with moved as (
      update stock_movements set created_at = ${at}
      where source_type = ${sourceType} and source_id = ${sourceId}
        and type in (${types})
      returning id
    ),
    consumed as (
      update stock_batch_consumptions set created_at = ${at}
      where movement_id in (select id from moved)
      returning batch_id
    ),
    created as (
      update stock_batches
      set created_at = ${at},
          updated_at = ${at},
          received_at = least(received_at, ${at})
      where movement_id in (select id from moved)
      returning id
    )
    update stock_batches set updated_at = ${at}
    where id in (select batch_id from consumed)
      and id not in (select id from created)
  `;
}

/**
 * Moves one counter sale (an order of channel `pos`, written by
 * `PosSales.sell`) to the simulated sale time: the order, its items,
 * pickup shipment and rate, counter payment and its cash operation,
 * `state_changes`, the closed
 * stock reservations and the `sale_pos` movements with their batches and
 * consumptions. Rows are found by the order id, never by timestamps.
 */
export async function backdateSale(
  db: Database,
  orderId: string,
  at: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      update orders set placed_at = ${at}, created_at = ${at}, updated_at = ${at}
      where id = ${orderId}
    `);
    await tx.execute(
      sql`update order_items set created_at = ${at} where order_id = ${orderId}`,
    );
    await tx.execute(sql`
      update shipping_rates set created_at = ${at}
      where shipment_id in (select id from shipments where order_id = ${orderId})
    `);
    await tx.execute(sql`
      update shipments set created_at = ${at}, updated_at = ${at}
      where order_id = ${orderId}
    `);
    await tx.execute(sql`
      update payments set created_at = ${at}, updated_at = ${at}, settled_at = ${at}
      where order_id = ${orderId}
    `);
    await tx.execute(
      sql`update cash_operations set created_at = ${at} where order_id = ${orderId}`,
    );
    await tx.execute(
      sql`update state_changes set created_at = ${at} where order_id = ${orderId}`,
    );
    await tx.execute(sql`
      update stock_reservations set created_at = ${at}, closed_at = ${at}
      where source_type = 'order' and source_id = ${orderId}
    `);
    await tx.execute(moveMovements('order', orderId, ['sale_pos'], at));
  });
}

/** Moves a shift opened by `CashShifts.open` to its simulated opening time. */
export async function backdateShiftOpen(
  db: Database,
  shiftId: string,
  at: Date,
): Promise<void> {
  await db.execute(sql`
    update cash_shifts set opened_at = ${at}, created_at = ${at}, updated_at = ${at}
    where id = ${shiftId}
  `);
}

/** Moves the close of a shift (`closed_at`, `updated_at`) to `at`. */
export async function backdateShiftClose(
  db: Database,
  shiftId: string,
  at: Date,
): Promise<void> {
  await db.execute(sql`
    update cash_shifts set closed_at = ${at}, updated_at = ${at}
    where id = ${shiftId}
  `);
}

/** Moves one cash in / out operation to its simulated time. */
export async function backdateCashOperation(
  db: Database,
  operationId: string,
  at: Date,
): Promise<void> {
  await db.execute(
    sql`update cash_operations set created_at = ${at} where id = ${operationId}`,
  );
}

/**
 * Moves every master-data row (all tables of the `public` schema with a
 * `created_at` column except the stock ledger and documents, which
 * `backdateStep` handles) to `at`. Runs once, after the master data is
 * written and before the history starts, on a database that held no business
 * data before the seed; seeded staff are found by their email domain.
 */
export async function backdateMasterData(
  db: Database,
  at: Date,
  staffEmailDomain: string,
): Promise<void> {
  const excluded = [
    'users',
    'location_stocks',
    'stock_movements',
    'stock_batches',
    'stock_batch_consumptions',
    ...Object.values(DOCUMENT_TABLES),
  ];
  const result = await db.execute<{
    table_name: string;
    has_updated_at: boolean;
  }>(sql`
    select c.table_name,
      exists (
        select 1 from information_schema.columns u
        where u.table_schema = 'public' and u.table_name = c.table_name
          and u.column_name = 'updated_at'
      ) as has_updated_at
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'created_at'
      and t.table_type = 'BASE TABLE'
      and c.table_name not in (${sql.join(
        excluded.map((t) => sql`${t}`),
        sql`, `,
      )})
    order by c.table_name
  `);
  await db.transaction(async (tx) => {
    for (const { table_name, has_updated_at } of result.rows) {
      const updated = has_updated_at ? sql`, updated_at = ${at}` : sql``;
      await tx.execute(
        sql`update ${sql.identifier(table_name)} set created_at = ${at}${updated}`,
      );
    }
    await tx.execute(sql`
      update users set created_at = ${at}, updated_at = ${at}
      where email like ${`%@${staffEmailDomain}`}
    `);
  });
}

/**
 * Sets `location_stocks.created_at` / `updated_at` to the times of the first
 * and the last movement of each row. Runs once, after the history.
 */
export async function backdateStockRows(db: Database): Promise<void> {
  await db.execute(sql`
    update location_stocks s
    set created_at = m.first_at, updated_at = m.last_at
    from (
      select location_id, variant_id,
        min(created_at) as first_at, max(created_at) as last_at
      from stock_movements
      group by location_id, variant_id
    ) m
    where m.location_id = s.location_id and m.variant_id = s.variant_id
  `);
}
