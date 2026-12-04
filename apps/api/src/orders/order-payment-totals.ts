import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/database.module.js';

/**
 * What has been paid for an order: the sum of its completed payments. The
 * payments module imports this one and orders may not query `payments`, so
 * `PaymentsService` registers the reader here (same pattern as
 * `OnlinePaymentGate`). Nothing registered is a wiring bug and throws.
 */
@Injectable()
export class OrderPaymentTotals {
  private read: ((tx: Transaction, orderId: string) => Promise<bigint>) | null =
    null;

  register(read: (tx: Transaction, orderId: string) => Promise<bigint>): void {
    this.read = read;
  }

  async paidFor(tx: Transaction, orderId: string): Promise<bigint> {
    if (!this.read) throw new Error('No payment totals reader is registered');
    return this.read(tx, orderId);
  }
}
