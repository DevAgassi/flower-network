import { ConflictException } from '@nestjs/common';
import { AccountsMovedError, CustomerLocks } from './customer-locks.js';
import { CustomerParts } from './customer-parts.js';

const locks = new CustomerLocks(
  { transaction: (work: (tx: unknown) => unknown) => work({}) } as never,
  new CustomerParts(),
);
/** As drizzle wraps an error of PostgreSQL. */
const pgError = (code: string) =>
  Object.assign(new Error('Failed query'), { cause: { code } });

describe('CustomerLocks.run', () => {
  it.each([
    ['the accounts moved', new AccountsMovedError()],
    ['the contact got an account', pgError('23505')],
    ['a new order is locked', pgError('55P03')],
  ])('starts again when %s', async (_name, error) => {
    const work = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
    await expect(locks.run(work)).resolves.toBe('ok');
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('gives up with 409 after three attempts', async () => {
    const work = vi.fn().mockRejectedValue(pgError('55P03'));
    await expect(locks.run(work)).rejects.toThrow(ConflictException);
    expect(work).toHaveBeenCalledTimes(3);
  });

  it('passes any other error on at once', async () => {
    const work = vi.fn().mockRejectedValue(pgError('40P01'));
    await expect(locks.run(work)).rejects.toThrow('Failed query');
    expect(work).toHaveBeenCalledTimes(1);
  });
});

describe('CustomerParts', () => {
  it('refuses to work while a module has not registered its part', async () => {
    const parts = new CustomerParts();
    parts.register('cart', { move: async () => {} });
    await expect(
      parts.move({} as never, { from: 'a', to: 'b' }),
    ).rejects.toThrow('orders');
  });
});
