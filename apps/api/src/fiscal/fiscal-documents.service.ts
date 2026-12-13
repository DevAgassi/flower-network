import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { type SQL, and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import { OrderReceiptLines } from '../orders/order-receipt-lines.service.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  FISCAL_DOCUMENT_RECORDED_TOPIC,
  type FiscalDocumentRecordedPayload,
  type FiscalQueue,
  fiscalQueueKey,
} from './fiscal-provider.js';
import { FiscalProviders } from './fiscal-providers.js';
import {
  type FiscalPayload,
  fiscalDocuments,
  fiscalOnlineShifts,
} from './fiscal.schema.js';
import {
  type ReceiptLine,
  type ReceiptLineSource,
  allocateReceiptLines,
  toStoredLines,
} from './receipt-lines.js';

type NewDocument = typeof fiscalDocuments.$inferInsert;

/** Where the documents of a fiscal shift are recorded and by whom. */
interface ShiftRegister {
  locationId: string;
  provider: string;
}

/** An online shift stays open at most this long (a PRRO shift: 24 h). */
export const ONLINE_SHIFT_MAX_HOURS = 23;

/**
 * An open online shift is stale, and must be closed before the next receipt,
 * once its business day in `timeZone` has ended or it has been open
 * `ONLINE_SHIFT_MAX_HOURS`. Database time on both sides.
 */
function staleOnlineShift(timeZone: string): SQL {
  return or(
    sql`${fiscalOnlineShifts.businessDay} < (now() at time zone ${timeZone})::date`,
    sql`${fiscalOnlineShifts.openedAt} <= now() - make_interval(hours => ${ONLINE_SHIFT_MAX_HOURS})`,
  )!;
}

/**
 * The sources of an online receipt, never without an item line. The receipt
 * is recorded in the transaction that settles a payment or refund the
 * provider has already made, often a webhook's: a throw there would leave the
 * money taken and the payment `pending` on every retry. Orders and returns
 * always have items, so this only guards against data the orders module
 * accepts today but might not tomorrow: an item named by the order number,
 * worth nothing, takes the amount that has no goods to go to.
 */
export function withItemLine(
  orderNumber: string,
  sources: readonly ReceiptLineSource[],
): readonly ReceiptLineSource[] {
  if (sources.some((source) => source.kind === 'item')) return sources;
  return [
    {
      kind: 'item',
      name: orderNumber,
      sku: null,
      quantity: 1,
      numerator: 0n,
      denominator: 1n,
    },
    ...sources,
  ];
}

/**
 * Records fiscal documents for the modules that move the money. Every method
 * runs in the caller's transaction, writes `fiscal_documents` rows with one
 * outbox message each that wakes the register's queue, and returns the
 * document id, or `null` when nothing is recorded (fiscalization off, or a
 * counter shift opened without it).
 *
 * Counter (FSC-01): a cash shift is fiscal from its `shift_open` document; the
 * other documents take the store and the provider from it, not from the
 * current config, so a shift stays on the provider it opened with.
 *
 * Online (FSC-02): one register for the network, its shifts in
 * `fiscal_online_shifts`, opened by the first receipt and closed when stale
 * (`closeOnlineShift`). Receipts hold the open shift `FOR SHARE`, a close
 * takes it `FOR UPDATE`, so a receipt's `seq` is never above its shift's
 * `shift_close`.
 *
 * Registration is `FiscalRegistrar`'s job; this service never calls a
 * provider.
 */
@Injectable()
export class FiscalDocuments {
  constructor(
    private readonly providers: FiscalProviders,
    private readonly receiptLines: OrderReceiptLines,
    private readonly settings: SettingsService,
    @Inject(Outbox) private readonly outbox: AppOutbox,
  ) {}

  /** Whether a `shift_open` document exists for the cash shift. */
  async isFiscalShift(tx: Transaction, cashShiftId: string): Promise<boolean> {
    return (await this.registerOf(tx, cashShiftId)) !== null;
  }

  /**
   * Whether a shift of this store with this cash rounding step can be
   * fiscalized (POS-07): true when no provider covers the store, or the
   * provider supports the step.
   */
  supportsCashRoundingStep(locationId: string, step: number): boolean {
    const provider = this.providers.current({
      register: 'counter',
      locationId,
    });
    return provider === null || provider.supportsCashRoundingStep(step);
  }

  /** `shift_open`; `null` when fiscalization is off. */
  async openShift(
    tx: Transaction,
    input: {
      locationId: string;
      cashShiftId: string;
      openingCash: bigint;
      userId: string;
    },
  ): Promise<string | null> {
    const provider = this.providers.current({
      register: 'counter',
      locationId: input.locationId,
    });
    if (!provider) return null;
    return this.insert(tx, {
      register: 'counter',
      locationId: input.locationId,
      cashShiftId: input.cashShiftId,
      kind: 'shift_open',
      provider: provider.name,
      payload: { openingCash: input.openingCash.toString() },
      userId: input.userId,
    });
  }

  /** `shift_close` (the Z-report); `null` when the shift is not fiscal. */
  async closeShift(
    tx: Transaction,
    input: { cashShiftId: string; userId: string },
  ): Promise<string | null> {
    const register = await this.registerOf(tx, input.cashShiftId);
    if (!register) return null;
    return this.insert(tx, {
      ...register,
      register: 'counter',
      cashShiftId: input.cashShiftId,
      kind: 'shift_close',
      userId: input.userId,
    });
  }

  /** A service receipt of cash put in or taken out; `null` when not fiscal. */
  async recordServiceOperation(
    tx: Transaction,
    input: {
      kind: 'cash_in' | 'cash_out';
      cashShiftId: string;
      cashOperationId: string;
      amount: bigint;
      userId: string;
    },
  ): Promise<string | null> {
    const register = await this.registerOf(tx, input.cashShiftId);
    if (!register) return null;
    return this.insert(tx, {
      ...register,
      register: 'counter',
      cashShiftId: input.cashShiftId,
      kind: input.kind,
      amount: input.amount,
      cashOperationId: input.cashOperationId,
      userId: input.userId,
    });
  }

  /**
   * A sale or return receipt; `null` when the shift is not fiscal. A return
   * points at the sale document of the same payment, when there is one (a
   * sale made before fiscalization has none). Throws when the lines do not
   * add up to the amount: a bug of the caller.
   */
  async recordReceipt(
    tx: Transaction,
    input: {
      kind: 'sale' | 'return';
      cashShiftId: string;
      cashOperationId: string;
      orderId: string;
      orderNumber: string;
      paymentId: string;
      /** Set for a `return`, null for a `sale`. */
      refundId: string | null;
      method: 'cash' | 'card';
      amount: bigint;
      /**
       * Signed cash rounding (POS-07), 0 for a card receipt; the drawer moved
       * `amount + cashRounding`. Lines keep adding up to the exact `amount`.
       */
      cashRounding: bigint;
      /** The cash shift's rounding step, null when cash is not rounded. */
      cashRoundingStep: number | null;
      lines: readonly ReceiptLine[];
      userId: string;
    },
  ): Promise<string | null> {
    const sum = input.lines.reduce((total, line) => total + line.amount, 0n);
    if (sum !== input.amount) {
      throw new Error(
        `Receipt lines add up to ${sum}, not to the amount ${input.amount}`,
      );
    }
    if ((input.kind === 'return') !== (input.refundId !== null)) {
      throw new Error('A refund id is set exactly for a return receipt');
    }
    const register = await this.registerOf(tx, input.cashShiftId);
    if (!register) return null;
    if (input.method === 'card' && input.cashRounding !== 0n) {
      throw new Error('A card receipt has no cash rounding');
    }
    const payload: FiscalPayload = {
      orderNumber: input.orderNumber,
      lines: toStoredLines(input.lines),
      ...(input.method === 'cash' && input.cashRoundingStep !== null
        ? { cashRoundingStep: input.cashRoundingStep }
        : {}),
    };
    return this.insert(tx, {
      ...register,
      register: 'counter',
      cashShiftId: input.cashShiftId,
      kind: input.kind,
      method: input.method,
      amount: input.amount,
      cashRounding: input.cashRounding,
      payload,
      orderId: input.orderId,
      paymentId: input.paymentId,
      refundId: input.refundId,
      cashOperationId: input.cashOperationId,
      relatedDocumentId:
        input.kind === 'return'
          ? await this.saleOfPayment(tx, input.paymentId)
          : null,
      userId: input.userId,
    });
  }

  /**
   * An online `sale` (a completed online payment) or `return` (a completed
   * refund of one), in the transaction that completes it; `null` when
   * fiscalization is off. Opens the online shift when none is open and closes
   * a stale one first. The lines are the order's, or the returned pieces of
   * `returnAuthorizationId`, shared over the amount like at the counter. A
   * return points at the sale document of the same payment, when there is
   * one (a payment completed before fiscalization has none).
   */
  async recordOnlineReceipt(
    tx: Transaction,
    input: {
      kind: 'sale' | 'return';
      orderId: string;
      paymentId: string;
      /** Set exactly for a `return`. */
      refundId: string | null;
      /** A `return` for returned goods: only their pieces are listed. */
      returnAuthorizationId: string | null;
      amount: bigint;
      /** `payments.provider` (`liqpay`). */
      paymentProvider: string;
      /** The payment's or refund's reference at that provider. */
      paymentRef: string | null;
      /** Who refunded; null when the system acted. */
      userId: string | null;
    },
  ): Promise<string | null> {
    if ((input.kind === 'return') !== (input.refundId !== null)) {
      throw new Error('A refund id is set exactly for a return receipt');
    }
    if (input.returnAuthorizationId !== null && input.kind !== 'return') {
      throw new Error('Only a return receipt lists returned pieces');
    }
    const current = this.providers.current({
      register: 'online',
      locationId: null,
    });
    if (!current) return null;
    const { orderNumber, locationId, sources } = input.returnAuthorizationId
      ? await this.receiptLines.forReturn(tx, input.returnAuthorizationId)
      : await this.receiptLines.forOrder(tx, input.orderId);
    const lines = allocateReceiptLines(
      input.amount,
      withItemLine(orderNumber, sources),
    );
    const shift = await this.openOnlineShift(tx, current.name);
    const payload: FiscalPayload = {
      orderNumber,
      lines: toStoredLines(lines),
      paymentProvider: input.paymentProvider,
      paymentRef: input.paymentRef,
    };
    return this.insert(tx, {
      register: 'online',
      locationId,
      onlineShiftId: shift.id,
      provider: shift.provider,
      kind: input.kind,
      method: 'card',
      amount: input.amount,
      payload,
      orderId: input.orderId,
      paymentId: input.paymentId,
      refundId: input.refundId,
      relatedDocumentId:
        input.kind === 'return'
          ? await this.saleOfPayment(tx, input.paymentId)
          : null,
      userId: input.userId,
    });
  }

  /**
   * Closes the open online shift with its `shift_close` (the Z-report) when
   * it is stale, or whenever it is open with `force` (the seed ends a
   * simulated day). Returns the `shift_close` id, or `null` when nothing was
   * closed. Waits for the receipts in flight (they hold the shift `FOR
   * SHARE`); a shift closed meanwhile by someone else is skipped.
   */
  async closeOnlineShift(
    tx: Transaction,
    options: { force?: boolean } = {},
  ): Promise<string | null> {
    const stale = options.force
      ? undefined
      : staleOnlineShift((await this.settings.read(tx)).timeZone);
    const [shift] = await tx
      .select({
        id: fiscalOnlineShifts.id,
        provider: fiscalOnlineShifts.provider,
      })
      .from(fiscalOnlineShifts)
      .where(and(isNull(fiscalOnlineShifts.closedAt), stale))
      .for('update');
    if (!shift) return null;
    const documentId = await this.insert(tx, {
      register: 'online',
      locationId: null,
      onlineShiftId: shift.id,
      provider: shift.provider,
      kind: 'shift_close',
      userId: null,
    });
    await tx
      .update(fiscalOnlineShifts)
      .set({ closedAt: sql`now()` })
      .where(eq(fiscalOnlineShifts.id, shift.id));
    return documentId;
  }

  /**
   * The open online shift, locked `FOR SHARE` until the caller commits, so a
   * close waits for the receipt. A stale shift is closed first, without a
   * share lock held (two receipts upgrading theirs would deadlock). When none
   * is open, one is opened with `provider` and its `shift_open`, which
   * commits with it, so every receipt of the shift has a higher `seq`. Two
   * receipts opening at once meet on the unique index of the open shift: the
   * second waits, inserts nothing, and shares the first one's shift.
   */
  private async openOnlineShift(
    tx: Transaction,
    provider: string,
  ): Promise<{ id: string; provider: string }> {
    const { timeZone } = await this.settings.read(tx);
    const [stale] = await tx
      .select({ id: fiscalOnlineShifts.id })
      .from(fiscalOnlineShifts)
      .where(
        and(isNull(fiscalOnlineShifts.closedAt), staleOnlineShift(timeZone)),
      );
    if (stale) await this.closeOnlineShift(tx);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const [open] = await tx
        .select({
          id: fiscalOnlineShifts.id,
          provider: fiscalOnlineShifts.provider,
        })
        .from(fiscalOnlineShifts)
        .where(isNull(fiscalOnlineShifts.closedAt))
        .for('share');
      if (open) return open;
      const [opened] = await tx
        .insert(fiscalOnlineShifts)
        .values({
          provider,
          businessDay: sql`(now() at time zone ${timeZone})::date`,
        })
        .onConflictDoNothing()
        .returning({
          id: fiscalOnlineShifts.id,
          provider: fiscalOnlineShifts.provider,
        });
      if (opened) {
        await this.insert(tx, {
          register: 'online',
          locationId: null,
          onlineShiftId: opened.id,
          provider: opened.provider,
          kind: 'shift_open',
          userId: null,
        });
        return opened;
      }
      // Another receipt opened one and committed (or closed it already):
      // read again.
    }
    throw new Error('Could not open an online fiscal shift');
  }

  /** The store and provider of the shift's `shift_open`; null when none. */
  private async registerOf(
    tx: Transaction,
    cashShiftId: string,
  ): Promise<ShiftRegister | null> {
    const [open] = await tx
      .select({
        locationId: fiscalDocuments.locationId,
        provider: fiscalDocuments.provider,
      })
      .from(fiscalDocuments)
      .where(
        and(
          eq(fiscalDocuments.cashShiftId, cashShiftId),
          eq(fiscalDocuments.kind, 'shift_open'),
        ),
      );
    // A counter document always has its store (CHECK fiscal_documents_register).
    return open
      ? { locationId: open.locationId!, provider: open.provider }
      : null;
  }

  private async saleOfPayment(
    tx: Transaction,
    paymentId: string,
  ): Promise<string | null> {
    const [sale] = await tx
      .select({ id: fiscalDocuments.id })
      .from(fiscalDocuments)
      .where(
        and(
          eq(fiscalDocuments.paymentId, paymentId),
          eq(fiscalDocuments.kind, 'sale'),
        ),
      );
    return sale?.id ?? null;
  }

  private async insert(
    tx: Transaction,
    values: Omit<NewDocument, 'id' | 'seq'> & {
      register: 'counter' | 'online';
    },
  ): Promise<string> {
    const [row] = await tx
      .insert(fiscalDocuments)
      .values(values)
      .returning({ id: fiscalDocuments.id });
    const queue: FiscalQueue =
      values.register === 'online'
        ? { register: 'online' }
        : { register: 'counter', locationId: values.locationId! };
    const payload: FiscalDocumentRecordedPayload = {
      register: values.register,
      locationId: queue.register === 'counter' ? queue.locationId : null,
      documentId: row.id,
    };
    await this.outbox.add(tx, {
      topic: FISCAL_DOCUMENT_RECORDED_TOPIC,
      key: fiscalQueueKey(queue),
      payload,
    });
    return row.id;
  }
}
