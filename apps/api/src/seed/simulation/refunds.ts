import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { AuthenticatedUser } from '../../identity/authenticated-user.js';
import type { RefundReason } from '../../payments/refund-limits.js';
import { backdateRefund, backdateWaive } from '../backdate.js';
import type { Random } from '../random.js';
import { localTime } from './clock.js';
import type { DayInfo, SimContext } from './context.js';

/** Share of the received returns whose money goes back. */
export const REFUND_SHARE = 0.7;
/** Share of the refunds that return the whole limit (the rest: half of it). */
export const FULL_SHARE = 0.5;
/** A tiny run still gets every kind of refund: the last days force one. */
const FORCE_WITHIN_DAYS = 3;
const SECOND_MS = 1000;
/** Online refunds are made right after the returns are received (20:10). */
const ONLINE_AT = { hour: 20, minute: 12 };
/** Counter refunds are paid out of the drawer before the 19:50 collection. */
const COUNTER_AT = { hour: 19, minute: 40 };

interface Candidate {
  id: string;
  number: string;
  returnId: string | null;
}

/**
 * The amount of a refund: the whole limit or half of it (a partial refund
 * leaves something to refund later). Never below one minor unit.
 */
export function refundAmount(limit: bigint, full: boolean): bigint {
  if (full) return limit;
  const half = limit / 2n;
  return half > 0n ? half : limit;
}

/** Online payments are those a provider took; the counter ones belong to `pos`. */
type Side = 'online' | 'counter';

/** Orders with a received return, a completed payment of the side and no refund yet. */
async function readReturned(
  ctx: SimContext,
  side: Side,
  storeId: string | null,
  before: Date,
): Promise<Candidate[]> {
  const op = side === 'counter' ? sql`=` : sql`<>`;
  const result = await ctx.db.execute<{
    id: string;
    number: string;
    return_id: string;
  }>(sql`
    select distinct on (o.id) o.id, o.number, ra.id as return_id
    from return_authorizations ra
    join orders o on o.id = ra.order_id
    where ra.state = 'received' and ra.received_at < ${before}
      and (${storeId}::uuid is null or o.location_id = ${storeId}::uuid)
      and exists (
        select 1 from payments p
        where p.order_id = o.id and p.state = 'completed'
          and p.provider ${op} 'pos')
      and not exists (select 1 from refunds r where r.order_id = o.id)
      and ra.refund_value > ra.refunded
    order by o.id, ra.id
  `);
  return result.rows.map((r) => ({
    id: r.id,
    number: r.number,
    returnId: r.return_id,
  }));
}

/**
 * The limit of a refund that names a return: the payment's limit, capped by
 * what is left of that return (PAY-06). Other refunds keep the limit.
 */
async function limitFor(
  ctx: SimContext,
  limit: bigint,
  returnId: string | null,
): Promise<bigint> {
  if (!returnId) return limit;
  const result = await ctx.db.execute<{ left: string }>(sql`
    select (refund_value - refunded)::text as "left"
    from return_authorizations where id = ${returnId}
  `);
  const left = BigInt(result.rows[0]?.left ?? '0');
  return left < limit ? left : limit;
}

/** Cancelled or expired online orders whose payment was never given back. */
async function readCancelled(ctx: SimContext): Promise<Candidate[]> {
  const result = await ctx.db.execute<{ id: string; number: string }>(sql`
    select o.id, o.number from orders o
    where o.state::text in ('cancelled', 'pickup_expired')
      and o.payment_total > o.refund_total
      and exists (
        select 1 from payments p
        where p.order_id = o.id and p.state = 'completed' and p.provider <> 'pos')
      and not exists (select 1 from refunds r where r.order_id = o.id)
    order by o.id
  `);
  return result.rows.map((r) => ({ ...r, returnId: null }));
}

/**
 * Asks for one refund through `RefundsService` (the admin, as in the API),
 * for the side's payment and the limit of the reason, then moves what the
 * call wrote to `at`. A refusal (a 4xx of the limits, an empty drawer) skips
 * the order. Returns the refund id, or `null` when nothing was refunded.
 */
async function refundOrder(
  ctx: SimContext,
  order: Candidate,
  reason: RefundReason,
  side: Side,
  full: boolean,
  at: Date,
): Promise<string | null> {
  const { db, services } = ctx;
  const admin = ctx.master.admin as AuthenticatedUser;
  const row = await services.orderTransitions.findByNumber(db, order.number);
  const summary = await services.refunds.summaryForOrder(row);
  const target = summary.find(
    (p) =>
      p.payment.state === 'completed' &&
      (p.payment.provider === 'pos') === (side === 'counter') &&
      (p.limits[reason] ?? 0n) > 0n,
  );
  if (!target) return null;
  const limit = await limitFor(
    ctx,
    target.limits[reason]!,
    reason === 'return' ? order.returnId : null,
  );
  if (limit <= 0n) return null;
  const mark = uuidv7();
  let refund;
  try {
    refund = await services.refunds.create(admin, order.number, randomUUID(), {
      paymentId: target.payment.id,
      amount: refundAmount(limit, full),
      reason,
      ...(order.returnId ? { returnId: order.returnId } : {}),
    });
  } catch (error) {
    if (error instanceof HttpException && error.getStatus() < 500) return null;
    throw error;
  }
  await backdateRefund(db, {
    refundId: refund.id,
    orderId: order.id,
    mark,
    at,
  });
  ctx.documents++;
  return refund.id;
}

/**
 * A refund whose provider never answers (`pending`): the provider call is
 * made to throw once, so the refund stays asked and waits for a person (the
 * resolve screen has something to show). The provider is put back after.
 */
async function leavePending(
  ctx: SimContext,
  order: Candidate,
  reason: RefundReason,
  at: Date,
): Promise<boolean> {
  const row = await ctx.services.orderTransitions.findByNumber(
    ctx.db,
    order.number,
  );
  const summary = await ctx.services.refunds.summaryForOrder(row);
  const provider = ctx.services.paymentProviders.get(
    summary.find((p) => p.payment.state === 'completed')?.payment.provider ??
      '',
  );
  if (!provider?.refund) return false;
  const original = Object.getOwnPropertyDescriptor(provider, 'refund');
  provider.refund = () => Promise.reject(new Error('No answer from provider'));
  const before = ctx.refundStats.pending;
  try {
    await refundOrderRaw(ctx, order, reason, at, uuidv7());
  } finally {
    // Put back exactly what was there: an own property (an arrow field) is
    // restored, otherwise deleting the override brings the class method back.
    if (original) Object.defineProperty(provider, 'refund', original);
    else Reflect.deleteProperty(provider, 'refund');
  }
  return ctx.refundStats.pending > before;
}

/** `refundOrder` for a call that is expected to answer 502 and leave a `pending` refund. */
async function refundOrderRaw(
  ctx: SimContext,
  order: Candidate,
  reason: RefundReason,
  at: Date,
  mark: string,
): Promise<void> {
  const { db, services } = ctx;
  const admin = ctx.master.admin as AuthenticatedUser;
  const row = await services.orderTransitions.findByNumber(db, order.number);
  const summary = await services.refunds.summaryForOrder(row);
  const target = summary.find(
    (p) => p.payment.state === 'completed' && (p.limits[reason] ?? 0n) > 0n,
  );
  if (!target) return;
  const limit = await limitFor(
    ctx,
    target.limits[reason]!,
    reason === 'return' ? order.returnId : null,
  );
  if (limit <= 0n) return;
  try {
    await services.refunds.create(admin, order.number, randomUUID(), {
      paymentId: target.payment.id,
      amount: refundAmount(limit, false),
      reason,
      ...(order.returnId ? { returnId: order.returnId } : {}),
    });
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
  }
  const pending = await db.execute<{ id: string }>(sql`
    select id from refunds
    where order_id = ${order.id} and state = 'pending' and id > ${mark}::uuid
  `);
  for (const { id } of pending.rows) {
    await backdateRefund(db, { refundId: id, orderId: order.id, mark, at });
    ctx.refundStats.pending++;
    ctx.documents++;
  }
}

/**
 * Online refunds at 20:12, after the day's returns: about 70 % of the
 * received returns of online orders get their money back (half of them the
 * whole value, the rest half of it); one cancelled paid order a day gets
 * `order_cancelled`. The last days force one return refund and one
 * cancelled one when the run has none, and the last day leaves one refund
 * `pending`: its provider did not answer.
 */
export async function runRefunds(ctx: SimContext, day: DayInfo): Promise<void> {
  const random = ctx.random.fork(`day${day.index}:refunds`);
  const at = localTime(
    ctx.timeZone,
    day.date,
    ONLINE_AT.hour,
    ONLINE_AT.minute,
  );
  let sequence = 0;
  const when = () => new Date(at.getTime() + sequence++ * SECOND_MS);
  const force = day.daysLeft < FORCE_WITHIN_DAYS;

  if (day.daysLeft === 0 && !ctx.refundStats.pending) {
    const asked: [Candidate, RefundReason][] = [
      ...(await readReturned(ctx, 'online', null, at)).map(
        (o): [Candidate, RefundReason] => [o, 'return'],
      ),
      ...(await readCancelled(ctx)).map((o): [Candidate, RefundReason] => [
        o,
        'order_cancelled',
      ]),
    ];
    for (const [order, reason] of asked) {
      if (await leavePending(ctx, order, reason, when())) break;
    }
  }

  for (const order of await readReturned(ctx, 'online', null, at)) {
    if (!random.chance(REFUND_SHARE) && !(force && !ctx.refundStats.online)) {
      continue;
    }
    const id = await refundOrder(
      ctx,
      order,
      'return',
      'online',
      random.chance(FULL_SHARE),
      when(),
    );
    if (id) ctx.refundStats.online++;
  }

  const cancelled = await readCancelled(ctx);
  if (cancelled.length && (random.chance(0.5) || force)) {
    const id = await refundOrder(
      ctx,
      random.pick(cancelled),
      'order_cancelled',
      'online',
      true,
      when(),
    );
    if (id) ctx.refundStats.cancelled++;
  }

  await runWaives(ctx, day, random, when());
}

/** Share of the received returns with something due that are closed without a refund. */
export const WAIVE_SHARE = 0.05;
/** Reasons staff give for closing a return without a refund. */
export const WAIVE_NOTES = [
  'Exchanged for another bouquet at the counter',
  'The customer declined the refund',
  'Settled with the customer outside the system',
  'Compensated with a discount on the next order',
] as const;

/**
 * Closes a few received returns that still have something due without a
 * refund (PAY-06), through `ReturnsService.waiveRefund` as the admin. The
 * last days force one when the run has none and a return waits.
 */
async function runWaives(
  ctx: SimContext,
  day: DayInfo,
  random: Random,
  at: Date,
): Promise<void> {
  // A return is rolled once: on the day it was received (the daily windows
  // of 24 hours tile), else the share would compound over the days.
  const due = await ctx.db.execute<{ id: string; fresh: boolean }>(sql`
    select ra.id,
      ra.received_at >= ${at}::timestamptz - interval '1 day' as fresh
    from return_authorizations ra
    join orders o on o.id = ra.order_id
    where ra.state = 'received' and ra.received_at < ${at}
      and ra.refund_waived_at is null and ra.refund_value > ra.refunded
      and o.payment_state::text in ('paid', 'partially_refunded')
      and o.payment_total > o.refund_total
    order by ra.id
  `);
  if (!due.rows.length) return;
  const force = day.daysLeft < FORCE_WITHIN_DAYS && !ctx.refundStats.waived;
  const chosen = force
    ? [random.pick(due.rows)]
    : due.rows.filter((row) => row.fresh && random.chance(WAIVE_SHARE));
  const admin = ctx.master.admin as AuthenticatedUser;
  for (const { id } of chosen) {
    await ctx.services.returns.waiveRefund(admin, id, random.pick(WAIVE_NOTES));
    await backdateWaive(ctx.db, { returnId: id, at });
    ctx.refundStats.waived++;
    ctx.documents++;
  }
}

/**
 * Counter refunds, paid out of the store's open shift at 19:40: a customer
 * who brought goods back to the counter a day earlier gets the money from
 * the drawer (cash or card, as they paid). One a day at most per store; the
 * last days force one when the run has none. An empty drawer skips it.
 */
export async function runCounterRefunds(
  ctx: SimContext,
  day: DayInfo,
  storeId: string,
  random: Random,
): Promise<void> {
  const at = localTime(
    ctx.timeZone,
    day.date,
    COUNTER_AT.hour,
    COUNTER_AT.minute,
  );
  const force = day.daysLeft < FORCE_WITHIN_DAYS && !ctx.refundStats.counter;
  if (!force && !random.chance(REFUND_SHARE)) return;
  for (const order of await readReturned(ctx, 'counter', storeId, at)) {
    const id = await refundOrder(
      ctx,
      order,
      'return',
      'counter',
      random.chance(FULL_SHARE),
      at,
    );
    if (id) {
      ctx.refundStats.counter++;
      return;
    }
  }
}
