import type { Transaction } from '../database/database.module.js';
import { OrderPaymentTotals } from './order-payment-totals.js';

describe('OrderPaymentTotals', () => {
  const tx = {} as Transaction;

  it('throws when no reader is registered', async () => {
    await expect(new OrderPaymentTotals().paidFor(tx, 'o1')).rejects.toThrow(
      'No payment totals reader is registered',
    );
  });

  it('returns the value of the registered reader, called with tx and order id', async () => {
    const totals = new OrderPaymentTotals();
    const read = vi.fn().mockResolvedValue(4200n);
    totals.register(read);

    await expect(totals.paidFor(tx, 'o1')).resolves.toBe(4200n);
    expect(read).toHaveBeenCalledWith(tx, 'o1');
  });

  it('throws when no refund reader is registered', async () => {
    const totals = new OrderPaymentTotals();
    totals.register(vi.fn());
    await expect(totals.refundedFor(tx, 'o1')).rejects.toThrow(
      'No refund totals reader is registered',
    );
  });

  it('returns the value of the registered refund reader, called with tx and order id', async () => {
    const totals = new OrderPaymentTotals();
    const read = vi.fn().mockResolvedValue(700n);
    totals.registerRefunds(read);

    await expect(totals.refundedFor(tx, 'o1')).resolves.toBe(700n);
    expect(read).toHaveBeenCalledWith(tx, 'o1');
  });
});
