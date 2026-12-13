import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import {
  FISCAL_DOCUMENT_RECORDED_TOPIC,
  type FiscalDocumentRecordedPayload,
} from './fiscal-provider.js';
import { FiscalProviders } from './fiscal-providers.js';
import { type FiscalPayload, fiscalDocuments } from './fiscal.schema.js';
import { type ReceiptLine, toStoredLines } from './receipt-lines.js';

type NewDocument = typeof fiscalDocuments.$inferInsert;

/** Where the documents of a fiscal shift are recorded and by whom. */
interface ShiftRegister {
  locationId: string;
  provider: string;
}

/**
 * Records the fiscal documents of the counter (FSC-01) for the modules that
 * make the cash changes. Every method runs in the caller's transaction, writes
 * one `fiscal_documents` row and one outbox message that wakes the store's
 * registrar, and returns the document id, or `null` when nothing is recorded
 * (fiscalization off, or the shift was opened without it).
 *
 * A shift is fiscal from its `shift_open` document: the other documents take
 * the store and the provider from it, not from the current config, so a shift
 * stays on the provider it opened with. Registration is `FiscalRegistrar`'s
 * job; this service never calls a provider.
 */
@Injectable()
export class FiscalDocuments {
  constructor(
    private readonly providers: FiscalProviders,
    @Inject(Outbox) private readonly outbox: AppOutbox,
  ) {}

  /** Whether a `shift_open` document exists for the cash shift. */
  async isFiscalShift(tx: Transaction, cashShiftId: string): Promise<boolean> {
    return (await this.registerOf(tx, cashShiftId)) !== null;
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
    const provider = this.providers.current();
    if (!provider) return null;
    return this.insert(tx, {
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
    const payload: FiscalPayload = {
      orderNumber: input.orderNumber,
      lines: toStoredLines(input.lines),
    };
    return this.insert(tx, {
      ...register,
      cashShiftId: input.cashShiftId,
      kind: input.kind,
      method: input.method,
      amount: input.amount,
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
    return open ?? null;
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
    values: Omit<NewDocument, 'id' | 'seq'>,
  ): Promise<string> {
    const [row] = await tx
      .insert(fiscalDocuments)
      .values(values)
      .returning({ id: fiscalDocuments.id });
    const payload: FiscalDocumentRecordedPayload = {
      locationId: values.locationId,
      documentId: row.id,
    };
    await this.outbox.add(tx, {
      topic: FISCAL_DOCUMENT_RECORDED_TOPIC,
      key: values.locationId,
      payload,
    });
    return row.id;
  }
}
