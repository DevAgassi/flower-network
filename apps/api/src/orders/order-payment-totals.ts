import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/database.module.js';

type Reader = (tx: Transaction, orderId: string) => Promise<bigint>;

/**
 * What has been paid for an order (the sum of its completed payments) and
 * what has been paid back (the sum of its completed refunds, PAY-03). The
 * payments module imports this one and orders may not query `payments` or
 * `refunds`, so `PaymentsService` and `RefundsService` register the readers
 * here (same pattern as `OnlinePaymentGate`). Nothing registered is a wiring
 * bug and throws.
 */
@Injectable()
export class OrderPaymentTotals {
  private read: Reader | null = null;
  private readRefunds: Reader | null = null;

  register(read: Reader): void {
    this.read = read;
  }

  registerRefunds(read: Reader): void {
    this.readRefunds = read;
  }

  async paidFor(tx: Transaction, orderId: string): Promise<bigint> {
    if (!this.read) throw new Error('No payment totals reader is registered');
    return this.read(tx, orderId);
  }

  async refundedFor(tx: Transaction, orderId: string): Promise<bigint> {
    if (!this.readRefunds) {
      throw new Error('No refund totals reader is registered');
    }
    return this.readRefunds(tx, orderId);
  }
}
