import { sql, type SQL } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Database, Transaction } from '../database/database.module.js';
import type { StockMovement } from '../inventory/inventory.schema.js';
import { pickupReminderAt } from '../orders/pickup-reminder.js';
import { ONLINE_PAYMENT_HOLD_MINUTES } from '../orders/payment-expiry.service.js';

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
  /** Only movements with an id above it (a UUIDv7 mark taken before the step). */
  afterId?: string,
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
        ${afterId ? sql`and id > ${afterId}::uuid` : sql``}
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
    await tx.execute(
      sql`update order_adjustments set created_at = ${at} where order_id = ${orderId}`,
    );
    await tx.execute(
      sql`update promotion_redemptions set created_at = ${at} where order_id = ${orderId}`,
    );
    await tx.execute(sql`
      update pos_discount_approvals
      set created_at = ${at}::timestamptz - interval '1 minute',
        expires_at = ${at}::timestamptz + interval '9 minutes'
      where order_id = ${orderId}
    `);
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

/**
 * Moves one return authorization (ORD-04) written by `ReturnsService` to the
 * simulated time `at`: the return row (created, and received or cancelled
 * when it got that far), its `return` and `write_off` movements with batches
 * and consumptions, and the `state_changes` rows of the step (found by the
 * UUIDv7 `mark` taken just before it). When the step also moved the order (the
 * last pieces came back), the order and its shipment get `updated_at = at`;
 * that is found by the order's own `state_changes` rows past the mark, never
 * by comparing timestamps.
 */
export async function backdateReturn(
  db: Database,
  step: {
    returnId: string;
    orderId: string;
    mark: string;
    at: Date;
    state: 'authorized' | 'received' | 'cancelled';
  },
): Promise<void> {
  const { returnId, orderId, mark, at, state } = step;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      update return_authorizations
      set created_at = ${at}, updated_at = ${at},
        received_at = case when state = 'received' then ${at}::timestamptz end,
        cancelled_at = case when state = 'cancelled' then ${at}::timestamptz end
      where id = ${returnId} and state::text = ${state}
    `);
    await tx.execute(sql`
      update state_changes set created_at = ${at}
      where order_id = ${orderId} and id > ${mark}::uuid
    `);
    await tx.execute(sql`
      update orders set updated_at = ${at}
      where id = ${orderId} and exists (
        select 1 from state_changes
        where order_id = ${orderId} and id > ${mark}::uuid
          and entity_type = 'order')
    `);
    await tx.execute(sql`
      update shipments set updated_at = ${at}
      where order_id = ${orderId} and exists (
        select 1 from state_changes
        where order_id = ${orderId} and id > ${mark}::uuid
          and entity_type = 'shipment')
    `);
    if (state === 'received') {
      await tx.execute(
        moveMovements('return', returnId, ['return', 'write_off'], at),
      );
    }
  });
}

/**
 * Moves a refund and what its service call wrote to the business time `at`:
 * the refund row, its counter cash operation, and the state changes and the
 * order stamp of the call (`mark` is a UUIDv7 taken before it, as in
 * `backdateReturn`). A refund still `pending` keeps no `settled_at`.
 */
export async function backdateRefund(
  db: Database,
  step: { refundId: string; orderId: string; mark: string; at: Date },
): Promise<void> {
  const { refundId, orderId, mark, at } = step;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      update refunds
      set created_at = ${at}, updated_at = ${at},
        settled_at = case when settled_at is not null then ${at}::timestamptz end
      where id = ${refundId}
    `);
    // A return refund moves the refunded sum of its return (PAY-06).
    await tx.execute(sql`
      update return_authorizations set updated_at = ${at}
      where id = (
        select return_authorization_id from refunds where id = ${refundId})
    `);
    await tx.execute(sql`
      update cash_operations set created_at = ${at} where refund_id = ${refundId}
    `);
    await tx.execute(sql`
      update state_changes set created_at = ${at}
      where order_id = ${orderId} and id > ${mark}::uuid
    `);
    await tx.execute(sql`
      update orders set updated_at = ${at}
      where id = ${orderId} and exists (
        select 1 from state_changes
        where order_id = ${orderId} and id > ${mark}::uuid
          and entity_type = 'order')
    `);
  });
}

/**
 * Moves the time of closing a return without a refund (PAY-06) to `at`: the
 * waive writes no `state_changes` row, so only the return itself is stamped.
 */
export async function backdateWaive(
  db: Database,
  step: { returnId: string; at: Date },
): Promise<void> {
  await db.execute(sql`
    update return_authorizations
    set refund_waived_at = ${step.at}, updated_at = ${step.at}
    where id = ${step.returnId}
  `);
}

/** What a step of an online order did (see `backdateOrderStep`). */
export type OrderStepKind =
  /** `placeFromCart`, and the payment right after it when both share the mark. */
  | 'place'
  /** `PaymentsService.start` / `settle`: the payment and the automatic confirm. */
  | 'pay'
  /** A transition that moves no stock and no deadline (`start_assembly`, `complete` of a courier order). */
  | 'transition'
  /** `mark_ready`: sets the pickup deadline. */
  | 'mark_ready'
  /** `dispatch` and the pickup handover: reservations consumed into `sale_online`. */
  | 'consume'
  /** `cancel`, `expire_pickup`: reservations released. */
  | 'release'
  /** The pickup handover: `consume`, and the counter payment with its cash operation. */
  | 'handover';

export interface OrderStepOptions {
  /** The delivery window the courier order is booked into (kind `place`). */
  slot?: { startsAt: Date; endsAt: Date };
  /** Hours the store holds a ready pickup (kind `mark_ready`). */
  pickupHoldHours?: number;
}

/**
 * Moves the rows one step of an online order wrote (services stamp the real
 * time) to the simulated business time `at`. `mark` is a UUIDv7 taken in Node
 * just before the step: row ids are UUIDv7 from Node, so `id > mark` selects
 * exactly the rows the step created (state changes, notifications, payments,
 * cash operations, movements), with no clock skew between Node and PostgreSQL
 * and no comparison of timestamps.
 *
 * Always: `orders.updated_at`, `shipments.updated_at`, the order's
 * `state_changes` and `notifications` of the step (a notification is written
 * as sent at `at`: the history sent its mail, the seed has no outbox),
 * payments and cash operations of the step.
 *
 * `place` also moves `placed_at`, `created_at`, the payment deadline, items,
 * adjustments, the shipment with its rates, the reservations and, for a
 * courier order, the slot booking. `mark_ready` sets the pickup deadline.
 * `consume` and `handover` close the reservations at `at` and move the
 * order's `sale_online` movements of the step; `release` closes them and
 * touches the slot the cancelled shipment gave back.
 */
export async function backdateOrderStep(
  db: Database,
  orderId: string,
  mark: string,
  at: Date,
  kind: OrderStepKind,
  options: OrderStepOptions = {},
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update orders set updated_at = ${at} where id = ${orderId}`,
    );
    await tx.execute(
      sql`update shipments set updated_at = ${at} where order_id = ${orderId}`,
    );
    await tx.execute(sql`
      update state_changes set created_at = ${at}
      where order_id = ${orderId} and id > ${mark}::uuid
    `);
    await tx.execute(sql`
      update notifications
      set status = 'sent', sent_at = ${at}, created_at = ${at}, updated_at = ${at}
      where order_id = ${orderId} and id > ${mark}::uuid
    `);
    await tx.execute(sql`
      update payments
      set created_at = ${at}, updated_at = ${at},
        settled_at = case when settled_at is not null then ${at}::timestamptz end
      where order_id = ${orderId} and id > ${mark}::uuid
    `);
    await tx.execute(sql`
      update cash_operations set created_at = ${at}
      where order_id = ${orderId} and id > ${mark}::uuid
    `);
    if (kind === 'place') {
      const deadline = new Date(
        at.getTime() + ONLINE_PAYMENT_HOLD_MINUTES * 60_000,
      );
      await tx.execute(sql`
        update orders
        set placed_at = ${at}, created_at = ${at},
          payment_expires_at = case
            when payment_method = 'online' and payment_state <> 'paid'
              then ${deadline}::timestamptz end
        where id = ${orderId}
      `);
      await tx.execute(
        sql`update order_items set created_at = ${at} where order_id = ${orderId}`,
      );
      await tx.execute(sql`
        update order_adjustments set created_at = ${at}
        where order_id = ${orderId}
      `);
      await tx.execute(sql`
        update shipping_rates set created_at = ${at}
        where shipment_id in (select id from shipments where order_id = ${orderId})
      `);
      await tx.execute(
        sql`update shipments set created_at = ${at} where order_id = ${orderId}`,
      );
      await tx.execute(sql`
        update stock_reservations set created_at = ${at}
        where source_type = 'order' and source_id = ${orderId}
      `);
      if (options.slot) await moveSlotBooking(tx, orderId, options.slot, at);
    } else if (kind === 'mark_ready') {
      const expires = new Date(
        at.getTime() + (options.pickupHoldHours ?? 0) * 3_600_000,
      );
      // A zero hold leaves no time before the deadline: no reminder (the CHECK).
      const remind = expires > at ? pickupReminderAt(at, expires) : null;
      await tx.execute(sql`
        update orders set pickup_expires_at = ${expires}::timestamptz,
          pickup_reminder_at = ${remind}::timestamptz
        where id = ${orderId}
      `);
    } else if (kind === 'consume' || kind === 'handover') {
      await closeReservations(tx, orderId, at);
      await tx.execute(
        moveMovements('order', orderId, ['sale_online'], at, mark),
      );
    } else if (kind === 'release') {
      await closeReservations(tx, orderId, at);
      // The cancelled courier shipment gave its place back: `release` stamped
      // the slot row with the real time.
      await tx.execute(sql`
        update delivery_slots set updated_at = ${at}
        where id in (select delivery_slot_id from shipments where order_id = ${orderId})
      `);
    }
  });
}

/**
 * Closes the reservations of an order that a step consumed or released: the
 * order has one closing step, so every reservation that is no longer active
 * was closed by it.
 */
async function closeReservations(
  tx: Transaction,
  orderId: string,
  at: Date,
): Promise<void> {
  await tx.execute(sql`
    update stock_reservations set closed_at = ${at}
    where source_type = 'order' and source_id = ${orderId} and state <> 'active'
  `);
}

/**
 * Moves the delivery slot booking of a courier order from the upcoming slot
 * `placeFromCart` could book (it refuses a slot that has started) to the
 * simulated one: `booked - 1` on the upcoming row, `booked + 1` on the row of
 * the simulated slot (inserted when missing), and the shipment's slot
 * reference and times. An upcoming row left empty is deleted.
 */
async function moveSlotBooking(
  tx: Transaction,
  orderId: string,
  slot: { startsAt: Date; endsAt: Date },
  at: Date,
): Promise<void> {
  const found = await tx.execute<{
    upcoming_id: string;
    location_id: string;
  }>(sql`
    select delivery_slot_id as upcoming_id, location_id
    from shipments where order_id = ${orderId} and delivery_slot_id is not null
  `);
  const row = found.rows[0];
  if (!row) throw new Error(`Order ${orderId} holds no delivery slot to move`);
  await tx.execute(sql`
    insert into delivery_slots
      (id, location_id, starts_at, ends_at, created_at, updated_at)
    values (${uuidv7()}, ${row.location_id}, ${slot.startsAt}, ${slot.endsAt}, ${at}, ${at})
    on conflict (location_id, starts_at) do nothing
  `);
  const simulated = await tx.execute<{ id: string }>(sql`
    select id from delivery_slots
    where location_id = ${row.location_id} and starts_at = ${slot.startsAt}
  `);
  const simulatedId = simulated.rows[0]!.id;
  await tx.execute(sql`
    update delivery_slots set booked = booked - 1, updated_at = ${at}
    where id = ${row.upcoming_id}
  `);
  await tx.execute(sql`
    update delivery_slots set booked = booked + 1, updated_at = ${at}
    where id = ${simulatedId}
  `);
  await tx.execute(sql`
    update shipments
    set delivery_slot_id = ${simulatedId}, slot_start = ${slot.startsAt},
      slot_end = ${slot.endsAt}
    where order_id = ${orderId}
  `);
  await tx.execute(sql`
    delete from delivery_slots
    where id = ${row.upcoming_id} and booked = 0 and capacity is null
      and not exists (
        select 1 from shipments where delivery_slot_id = ${row.upcoming_id}
      )
  `);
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

/**
 * Moves the fiscal documents of a shift to their simulated times (FSC-01):
 * `shift_open` to the opening, `shift_close` to the close, every other
 * document to the time of its cash operation. Registered documents are
 * registered the moment they were made. Run after the shift's operations,
 * open and close are backdated.
 */
export async function backdateFiscalDocuments(
  db: Database,
  shiftId: string,
): Promise<void> {
  await db.execute(sql`
    update fiscal_documents d
    set created_at = t.at, updated_at = t.at, next_attempt_at = t.at,
      registered_at = case when d.registered_at is not null then t.at end
    from (
      select d2.id,
        case d2.kind
          when 'shift_open' then s.opened_at
          when 'shift_close' then s.closed_at
          else c.created_at
        end as at
      from fiscal_documents d2
      join cash_shifts s on s.id = d2.cash_shift_id
      left join cash_operations c on c.id = d2.cash_operation_id
      where d2.cash_shift_id = ${shiftId}
    ) t
    where d.id = t.id
  `);
}

/**
 * Moves the online fiscal shifts of one simulated day (FSC-02) and their
 * documents to their simulated times. `mark` is a UUIDv7 taken in Node
 * before the day's online payments, so `id > mark` selects exactly the
 * shifts and documents of the day. A receipt takes the time of the payment or
 * refund it records, `shift_open` the time of the first receipt (the shift
 * opens with it), `shift_close` `closedAt`; registered documents are
 * registered the moment they were made. The receipt mails the registrar
 * queued are written as sent then. Run after the day's shift is closed and
 * its queue is registered.
 */
export async function backdateOnlineShifts(
  db: Database,
  mark: string,
  businessDay: string,
  closedAt: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      update fiscal_documents d
      set created_at = t.at, updated_at = t.at, next_attempt_at = t.at,
        registered_at = case when d.registered_at is not null then t.at end
      from (
        select d2.id, coalesce(p.settled_at, r.settled_at) as at
        from fiscal_documents d2
        left join payments p on p.id = d2.payment_id and d2.kind = 'sale'
        left join refunds r on r.id = d2.refund_id and d2.kind = 'return'
        where d2.register = 'online' and d2.id > ${mark}::uuid
          and d2.kind in ('sale', 'return')
      ) t
      where d.id = t.id
    `);
    await tx.execute(sql`
      update fiscal_online_shifts s
      set business_day = ${businessDay}::date,
        opened_at = (
          select min(d.created_at) from fiscal_documents d
          where d.online_shift_id = s.id and d.kind in ('sale', 'return')),
        closed_at = case when s.closed_at is not null then ${closedAt}::timestamptz end
      where s.id > ${mark}::uuid
        and exists (
          select 1 from fiscal_documents d
          where d.online_shift_id = s.id and d.kind in ('sale', 'return'))
    `);
    await tx.execute(sql`
      update fiscal_documents d
      set created_at = t.at, updated_at = t.at, next_attempt_at = t.at,
        registered_at = case when d.registered_at is not null then t.at end
      from (
        select d2.id,
          case d2.kind when 'shift_open' then s.opened_at else s.closed_at end as at
        from fiscal_documents d2
        join fiscal_online_shifts s on s.id = d2.online_shift_id
        where d2.register = 'online' and d2.id > ${mark}::uuid
          and d2.kind in ('shift_open', 'shift_close')
      ) t
      where d.id = t.id
    `);
    await tx.execute(sql`
      update notifications n
      set status = 'sent', sent_at = d.registered_at, created_at = d.registered_at,
        updated_at = d.registered_at
      from fiscal_documents d
      where n.dedupe_key = 'fiscal:' || d.id::text
        and d.register = 'online' and d.id > ${mark}::uuid
        and d.registered_at is not null
    `);
  });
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
