import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.module.js';
import {
  type ShipmentMethod,
  type ShipmentRow,
  shipments,
} from './fulfillment.schema.js';
import {
  nextShipmentState,
  type ShipmentEvent,
} from './shipment-state-machine.js';

/** What placing an order needs to create its shipment. */
export interface NewShipment {
  orderId: string;
  locationId: string;
  method: ShipmentMethod;
  /** Required for `courier`, ignored for `pickup`. */
  address?: string;
}

/** Result of applying an event: the updated row, or the refused one. */
export type ShipmentApplyResult =
  | { applied: true; shipment: ShipmentRow }
  | { applied: false; shipment: ShipmentRow };

/**
 * Shipments of orders (FUL-01). Every method runs in the caller's
 * transaction: the orders module creates the shipment while placing and moves
 * it while transitioning the order, so both commit together.
 */
@Injectable()
export class ShipmentsService {
  /** Inserts the order's shipment, `pending`. */
  async create(tx: Transaction, input: NewShipment): Promise<ShipmentRow> {
    if (input.method === 'courier' && !input.address) {
      throw new Error('A courier shipment needs an address');
    }
    const [row] = await tx
      .insert(shipments)
      .values({
        orderId: input.orderId,
        locationId: input.locationId,
        method: input.method,
        deliveryAddress: input.method === 'courier' ? input.address! : null,
      })
      .returning();
    return row!;
  }

  /**
   * Locks the order's shipment and applies `event`. Refused (wrong state or
   * method) → `{ applied: false }` with the unchanged row, so the caller can
   * explain it in its own terms. Throws when the order has no shipment: every
   * order gets one at placement.
   */
  async apply(
    tx: Transaction,
    orderId: string,
    event: ShipmentEvent,
  ): Promise<ShipmentApplyResult> {
    const [shipment] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.orderId, orderId))
      .for('update');
    if (!shipment) throw new Error(`Order ${orderId} has no shipment`);
    const to = nextShipmentState(shipment.state, shipment.method, event);
    if (!to) return { applied: false, shipment };
    const [updated] = await tx
      .update(shipments)
      .set({ state: to })
      .where(eq(shipments.id, shipment.id))
      .returning();
    return { applied: true, shipment: updated! };
  }

  /** The order's shipment; throws when missing (see `apply`). */
  async forOrder(
    db: Database | Transaction,
    orderId: string,
  ): Promise<ShipmentRow> {
    const [shipment] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.orderId, orderId));
    if (!shipment) throw new Error(`Order ${orderId} has no shipment`);
    return shipment;
  }
}
