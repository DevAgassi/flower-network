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
});
