import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { asc, inArray } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { CustomerParts } from './customer-parts.js';
import { type CustomerRow, customers } from './customers.schema.js';

/** Each retry means that the accounts changed before they were locked. */
const MAX_ATTEMPTS = 3;

/** The accounts are not as they were found: look again. */
export class AccountsMovedError extends Error {}

const UNIQUE_VIOLATION = '23505';
const LOCK_NOT_AVAILABLE = '55P03';

function changedMeanwhile(error: unknown): boolean {
  if (error instanceof AccountsMovedError) return true;
  const { cause, code } = error as { cause?: { code?: string }; code?: string };
  // A first sign-in created the account of the same contact, or a new order
  // of the account is being changed (`CustomerLocks.lock`).
  return [UNIQUE_VIOLATION, LOCK_NOT_AVAILABLE].includes(
    cause?.code ?? code ?? '',
  );
}

/** Locks of whole accounts: changing the contacts, joining, deleting. */
@Injectable()
export class CustomerLocks {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly parts: CustomerParts,
  ) {}

  /** A transaction that starts again when the accounts changed meanwhile. */
  async run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction(work);
      } catch (error) {
        if (!changedMeanwhile(error)) throw error;
        if (attempt === MAX_ATTEMPTS) {
          throw new ConflictException('The account is changing. Try again.');
        }
      }
    }
  }

  /**
   * Locks the customers in id order, so two joins in opposite directions wait
   * for each other instead of deadlocking. `FOR UPDATE` also waits for an
   * order or a cart being written (`CustomersService.hold`). First in the
   * transaction, inside `run`.
   *
   * `leaving` is the account that the transaction deletes; its orders change
   * too. A payment locks only the order, but PostgreSQL checks the foreign key
   * again when a transaction updates a row twice, and then the payment needs
   * the customer. So the orders come first, before the customer. An order
   * placed in between cannot be waited for any more: `run` starts again.
   */
  async lock(
    tx: Transaction,
    ids: string[],
    leaving?: string,
  ): Promise<CustomerRow[]> {
    if (leaving) await this.parts.lock(tx, leaving, { noWait: false });
    const rows = await tx
      .select()
      .from(customers)
      .where(inArray(customers.id, ids))
      .orderBy(asc(customers.id))
      .for('update');
    if (leaving) await this.parts.lock(tx, leaving, { noWait: true });
    return rows;
  }
}
