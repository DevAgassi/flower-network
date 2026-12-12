import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { AuthenticatedUser } from '../../identity/authenticated-user.js';
import { orderItems, orders } from '../../orders/orders.schema.js';
import {
  isRestockable,
  type ReturnDecision,
} from '../../orders/return-plan.js';
import { createReturnRequestSchema } from '../../orders/returns.contract.js';
import { backdateReturn } from '../backdate.js';
import type { Random } from '../random.js';
import { localTime } from './clock.js';
import type { DayInfo, SimContext } from './context.js';

/** Share of the completed orders a customer brings back (a quality complaint). */
export const RETURN_SHARE = 0.02;
/** Share of the returns that is an unused item put back on the shelf. */
export const RESTOCK_SHARE = 0.25;
/** Share of the courier deliveries nobody accepts: the bouquet comes back. */
export const DELIVERY_FAIL_SHARE = 0.01;

const HOUR_MS = 3_600_000;
const SECOND_MS = 1000;
/** Returns are received after the write-offs (20:00) and before the counts (20:30). */
const RETURNS_AT = { hour: 20, minute: 10 };
/** Orders of the last 36 hours may come back. */
const RETURN_WINDOW_MS = 36 * HOUR_MS;
/** A tiny run still gets a received return: the last days force one. */
const FORCE_WITHIN_DAYS = 3;

/** An order line the return planner may pick: it took pieces from the shelf. */
export interface ReturnableLine {
  id: string;
  /** Sold on a stocked variant that went out as itself (can be restocked). */
  restockable: boolean;
}

export interface PlannedReturn {
  reason: 'quality' | 'changed_mind';
  orderItemId: string;
  qty: 1;
  decision: Extract<ReturnDecision, 'restock' | 'write_off'>;
}

/**
 * One piece of one line: a restock of an unused item (`changed_mind`) now and
 * then, otherwise a quality complaint, the piece is thrown away (`write_off`).
 * `null` when the order has no line to return.
 */
export function planReturn(
  lines: readonly ReturnableLine[],
  random: Random,
): PlannedReturn | null {
  if (!lines.length) return null;
  const restockable = lines.filter((l) => l.restockable);
  if (restockable.length && random.chance(RESTOCK_SHARE)) {
    return {
      reason: 'changed_mind',
      orderItemId: random.pick(restockable).id,
      qty: 1,
      decision: 'restock',
    };
  }
  return {
    reason: 'quality',
    orderItemId: random.pick(lines).id,
    qty: 1,
    decision: 'write_off',
  };
}

interface Candidate {
  id: string;
  number: string;
}

/**
 * Completed orders of the store from the last 36 hours that have no return
 * yet (a read of the orders tables: the simulation state, never a write).
 */
async function readCandidates(
  ctx: SimContext,
  storeId: string,
  at: Date,
): Promise<Candidate[]> {
  return ctx.db
    .select({ id: orders.id, number: orders.number })
    .from(orders)
    .where(
      and(
        eq(orders.locationId, storeId),
        eq(orders.state, 'completed'),
        gt(orders.updatedAt, new Date(at.getTime() - RETURN_WINDOW_MS)),
        sql`not exists (
          select 1 from return_authorizations ra
          where ra.order_id = "orders"."id")`,
      ),
    )
    .orderBy(asc(orders.id));
}

/** Lines of the order that took pieces from the shelf, with the restock rule. */
async function readReturnableLines(
  ctx: SimContext,
  orderId: string,
): Promise<ReturnableLine[]> {
  const lines = await ctx.db
    .select({
      id: orderItems.id,
      qty: orderItems.qty,
      kind: orderItems.kind,
      variantId: orderItems.variantId,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.id));
  const basis = await ctx.services.reservations.saleBasis(ctx.db, {
    type: 'order',
    id: orderId,
  });
  return lines
    .filter((l) => basis.has(l.id))
    .map((l) => ({
      id: l.id,
      restockable: isRestockable(l, basis.get(l.id)),
    }));
}

/**
 * Creates a return through `ReturnsService` and takes it to `finalState`
 * (`authorized`: left open, `received`, `cancelled`), then moves what the
 * step wrote to the business time `at`.
 */
async function recordReturn(
  ctx: SimContext,
  actor: AuthenticatedUser,
  order: Candidate,
  input: {
    reason: 'quality' | 'changed_mind' | 'delivery_failed';
    items: { orderItemId: string; qty: number; decision: ReturnDecision }[];
  },
  finalState: 'authorized' | 'received' | 'cancelled',
  at: Date,
): Promise<void> {
  const { db, services } = ctx;
  const mark = uuidv7();
  const created = await services.returns.create(
    actor,
    createReturnRequestSchema.parse({
      orderNumber: order.number,
      reason: input.reason,
      items: input.items,
    }),
  );
  const id = created.ret.id;
  if (finalState === 'received') {
    await services.returns.receive(actor, id);
    ctx.returnsReceived++;
  } else if (finalState === 'cancelled') {
    await services.returns.cancel(actor, id);
  }
  await backdateReturn(db, {
    returnId: id,
    orderId: order.id,
    mark,
    at,
    state: finalState,
  });
  ctx.documents++;
}

/**
 * Returns at 20:10 network local time: about 2 % of the completed orders of
 * the last 36 hours come back (one piece of one line, thrown away as a
 * quality complaint, now and then an unused item restocked), received by a
 * florist of the store. The last two days leave one return `cancelled` and
 * one `authorized`; a run without any received return by its last days gets
 * one, so a tiny database shows them too. Stock moves through the ledger in
 * `ReturnsService.receive` like everywhere else.
 */
export async function runReturns(ctx: SimContext, day: DayInfo): Promise<void> {
  const random = ctx.random.fork(`day${day.index}:returns`);
  const at = localTime(
    ctx.timeZone,
    day.date,
    RETURNS_AT.hour,
    RETURNS_AT.minute,
  );
  let sequence = 0;
  const when = () => new Date(at.getTime() + sequence++ * SECOND_MS);
  const used = new Set<string>();
  let spare: { store: number; order: Candidate }[] = [];

  for (const [storeIndex, store] of ctx.master.stores.entries()) {
    const florist = store.florists[day.index % store.florists.length]!;
    for (const order of await readCandidates(ctx, store.id, at)) {
      const force =
        day.daysLeft < FORCE_WITHIN_DAYS && ctx.returnsReceived === 0;
      if (!random.chance(RETURN_SHARE) && !force) {
        spare.push({ store: storeIndex, order });
        continue;
      }
      const planned = planReturn(
        await readReturnableLines(ctx, order.id),
        random,
      );
      if (!planned) continue;
      used.add(order.id);
      await recordReturn(
        ctx,
        florist,
        order,
        {
          reason: planned.reason,
          items: [
            {
              orderItemId: planned.orderItemId,
              qty: planned.qty,
              decision: planned.decision,
            },
          ],
        },
        'received',
        when(),
      );
    }
  }

  // The last days keep one cancelled and one open authorization.
  const leave: 'cancelled' | 'authorized' | null =
    day.daysLeft === 1 ? 'cancelled' : day.daysLeft === 0 ? 'authorized' : null;
  if (!leave) return;
  spare = spare.filter((s) => !used.has(s.order.id));
  for (const { store: storeIndex, order } of spare) {
    const store = ctx.master.stores[storeIndex]!;
    const planned = planReturn(
      await readReturnableLines(ctx, order.id),
      random.fork('left-open'),
    );
    if (!planned) continue;
    await recordReturn(
      ctx,
      store.florists[day.index % store.florists.length]!,
      order,
      {
        reason: planned.reason,
        items: [
          {
            orderItemId: planned.orderItemId,
            qty: planned.qty,
            decision: planned.decision,
          },
        ],
      },
      leave,
      when(),
    );
    return;
  }
}

/**
 * A courier delivery nobody accepted: the whole order comes back to the
 * store, `delivery_failed`, every line thrown away (flowers do not survive
 * the trip). Replaces the `complete` of the order at its delivery time; the
 * receive moves the order to `returned`.
 */
export async function failDelivery(
  ctx: SimContext,
  actor: AuthenticatedUser,
  order: { orderId: string; number: string },
  at: Date,
): Promise<void> {
  const lines = await ctx.db
    .select({ id: orderItems.id, qty: orderItems.qty })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.orderId))
    .orderBy(asc(orderItems.id));
  await recordReturn(
    ctx,
    actor,
    { id: order.orderId, number: order.number },
    {
      reason: 'delivery_failed',
      items: lines.map((l) => ({
        orderItemId: l.id,
        qty: l.qty,
        decision: 'write_off' as const,
      })),
    },
    'received',
    at,
  );
}
