import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/database.module.js';

/** The account that goes away and the one that stays. */
export interface CustomerJoin {
  from: string;
  to: string;
}

/** What a module does with its rows of a customer. */
export interface CustomerPart {
  /** Moves the rows when two accounts are joined; both are locked in `tx`. */
  move(tx: Transaction, join: CustomerJoin): Promise<void>;
  /**
   * Locks the rows of an account that is about to go, for a module whose
   * transactions can hold a row and only then need the customer (see
   * `CustomerLocks.lock`). With `noWait` it throws the PostgreSQL error
   * `55P03` when another transaction has one.
   */
  lock?(
    tx: Transaction,
    customerId: string,
    options: { noWait: boolean },
  ): Promise<void>;
}

/** The modules that keep rows of a customer, in the order they are moved. */
const PARTS = ['cart', 'orders'] as const;
type PartName = (typeof PARTS)[number];

/**
 * What other modules keep for a customer, for joining two accounts (IAM-09)
 * and deleting one. Those modules import this one, so each registers its part
 * here (same pattern as `OnlinePaymentGate`). A missing one is a wiring bug
 * and throws: a join would delete the cart and unlink the orders.
 */
@Injectable()
export class CustomerParts {
  private readonly parts = new Map<PartName, CustomerPart>();

  register(name: PartName, part: CustomerPart): void {
    this.parts.set(name, part);
  }

  /** The caller has locked both customers with `CustomerLocks`. */
  async move(tx: Transaction, join: CustomerJoin): Promise<void> {
    for (const part of this.all()) await part.move(tx, join);
  }

  async lock(
    tx: Transaction,
    customerId: string,
    options: { noWait: boolean },
  ): Promise<void> {
    for (const part of this.all()) await part.lock?.(tx, customerId, options);
  }

  private all(): CustomerPart[] {
    return PARTS.map((name) => {
      const part = this.parts.get(name);
      if (!part) throw new Error(`No customer part ${name} is registered`);
      return part;
    });
  }
}
