import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.module.js';
import {
  type StateChangeField,
  type StateChangeRow,
  stateChangeEntity,
  stateChanges,
} from './state-changes.schema.js';

/** One transition to record. */
export interface NewStateChange {
  orderId: string;
  entityType: (typeof stateChangeEntity.enumValues)[number];
  entityId: string;
  field: StateChangeField;
  /** `null` when the entity is created in `nextState`. */
  previousState: string | null;
  nextState: string;
  /** The machine event; `null` at creation. */
  event: string | null;
  /** The staff user, or `null` for the system or the customer. */
  userId: string | null;
}

/**
 * The history of state machines (ORD-05). Writers call `record` in the
 * transaction of the change, so a change and its row commit together.
 */
@Injectable()
export class StateChanges {
  async record(tx: Transaction, change: NewStateChange): Promise<void> {
    await tx.insert(stateChanges).values(change);
  }

  /** The order's rows (order, its payments, its shipment), oldest first. */
  async forOrder(
    db: Database | Transaction,
    orderId: string,
  ): Promise<StateChangeRow[]> {
    return db
      .select()
      .from(stateChanges)
      .where(eq(stateChanges.orderId, orderId))
      .orderBy(asc(stateChanges.id));
  }
}
