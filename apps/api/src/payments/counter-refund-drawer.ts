import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/database.module.js';

/** The store's open cash shift, locked for a counter refund. */
export interface LockedShift {
  shiftId: string;
  /** What should be in the drawer now, minor units. */
  expectedCash: bigint;
  /** The shift's cash rounding step (POS-07), null when cash is not rounded. */
  cashRoundingStep: number | null;
}

/** What `pos` provides to refund counter payments (PAY-03). */
export interface CounterRefundDrawerImpl {
  /**
   * The open shift of the store `FOR UPDATE` and its expected cash;
   * `409 shift_not_open` when there is none.
   */
  lockForRefund(tx: Transaction, locationId: string): Promise<LockedShift>;
  /** Writes the `refund` cash operation of a counter refund in the caller's transaction. */
  record(
    tx: Transaction,
    input: {
      shiftId: string;
      refundId: string;
      /** The refunded payment: a fiscal return refers to its sale. */
      paymentId: string;
      /** Set for a refund with reason `return`: its pieces are the receipt lines. */
      returnAuthorizationId: string | null;
      orderId: string;
      method: 'cash' | 'card';
      amount: bigint;
      /** Signed cash rounding of a cash refund (POS-07); 0 for a card refund. */
      cashRounding: bigint;
      userId: string;
    },
  ): Promise<void>;
}

/**
 * The seam from payments to the counter's cash drawer. The pos module imports
 * payments and payments may not query pos tables, so `CashShifts` registers
 * the implementation here (same pattern as `OrderPaymentTotals`). Nothing
 * registered is a wiring bug and throws.
 */
@Injectable()
export class CounterRefundDrawer {
  private impl: CounterRefundDrawerImpl | null = null;

  register(impl: CounterRefundDrawerImpl): void {
    this.impl = impl;
  }

  lockForRefund(tx: Transaction, locationId: string): Promise<LockedShift> {
    return this.registered().lockForRefund(tx, locationId);
  }

  record(
    tx: Transaction,
    input: Parameters<CounterRefundDrawerImpl['record']>[1],
  ): Promise<void> {
    return this.registered().record(tx, input);
  }

  private registered(): CounterRefundDrawerImpl {
    if (!this.impl) {
      throw new Error('No counter refund drawer is registered');
    }
    return this.impl;
  }
}
