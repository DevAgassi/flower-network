import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { roundCash } from '@flower/i18n';
import { sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { AvailabilityService } from '../inventory/availability.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import { OrderTransitions } from '../orders/order-transitions.service.js';
import {
  type OrderView,
  OrdersService,
  type PosBouquetInput,
} from '../orders/orders.service.js';
import type { PaymentRow } from '../payments/payments.schema.js';
import { PaymentsService } from '../payments/payments.service.js';
import { CASH_ROUNDS_TO_ZERO, CashShifts } from './cash-shifts.service.js';

/** What the POS screen sends for a sale (validated by the contract). */
export interface PosSaleInput {
  locationId: string;
  lines: readonly { variantId: string; qty: number }[];
  /** Custom bouquets built at the counter (POS-04). */
  bouquets: readonly PosBouquetInput[];
  paymentMethod: 'pos_cash' | 'pos_card';
  expectedTotal: bigint;
  /** The cash due the cashier showed; set exactly for `pos_cash` (the contract checks). */
  expectedCashDue?: bigint;
}

/** A counter sale: the order as it ended and its counter payment. */
export interface PosSale {
  view: OrderView;
  payment: PaymentRow;
}

/** A product row of the POS search with its availability at the store. */
export interface PosProduct {
  variantId: string;
  productName: string;
  label: string[];
  sku: string;
  unitPrice: bigint;
  kitType: 'none' | 'stocked' | 'made_to_order';
  availableQty: number;
}

/**
 * The code of the `409` that refuses a sale whose computed total differs
 * from the one the cashier showed.
 */
export const POS_TOTAL_CHANGED = 'pos_total_changed';

/**
 * Counter sales (POS-01): composes `orders` (the order), `payments` (the
 * counter payment) and the order state machine (`sell`) in one transaction.
 * Lives in its own module because `payments` imports `orders`, not the other
 * way round.
 */
@Injectable()
export class PosSales {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly transitions: OrderTransitions,
    private readonly catalog: CatalogService,
    private readonly availability: AvailabilityService,
    private readonly locations: LocationsService,
    private readonly shifts: CashShifts,
  ) {}

  /**
   * One transaction: lock the idempotency key, return the sale already made
   * with it (`409` when it was made at another store), otherwise lock the
   * store's open cash shift (`409 shift_not_open`), write the order, check
   * the total against `expectedTotal` and, for cash, the total rounded to the
   * shift's step against `expectedCashDue` (`409 pos_total_changed` with
   * `total` and `cashDue`, nothing is kept; `409 cash_rounds_to_zero`),
   * take the counter payment for the whole total (the rounding is stored
   * beside it), record it in the shift and `sell` the order. `403` outside the user's locations, `404`
   * not an active store, `409` for stock and items not for sale.
   */
  async sell(
    user: AuthenticatedUser,
    key: string,
    body: PosSaleInput,
  ): Promise<PosSale> {
    assertLocationAccess(user, body.locationId);
    return this.db.transaction(async (tx) => {
      // Same-key requests queue here; the second finds the first's sale.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`,
      );
      const existing = await this.orders.findPosSale(tx, key);
      if (existing) {
        if (existing.order.locationId !== body.locationId) {
          throw new ConflictException(
            'This idempotency key was used for a sale at another store',
          );
        }
        const [payment] = await this.payments.listForOrder(
          existing.order.id,
          tx,
        );
        return { view: existing, payment: payment! };
      }

      // A warehouse or unknown id has no shift: answer 404, not shift_not_open.
      if (!(await this.locations.isActiveStore(body.locationId, tx))) {
        throw new NotFoundException('Store not found');
      }
      // Shared lock for the rest of the transaction: a close waits for us.
      const shift = await this.shifts.lockOpenShift(tx, body.locationId);
      const created = await this.orders.createPosSale(tx, {
        locationId: body.locationId,
        lines: body.lines,
        bouquets: body.bouquets,
        key,
      });
      if (created.order.total !== body.expectedTotal) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: POS_TOTAL_CHANGED,
          message: 'The total changed since the ticket was built',
          total: created.order.total.toString(),
          cashDue: roundCash(
            created.order.total,
            shift.cashRoundingStep,
          ).toString(),
        });
      }
      const cash = body.paymentMethod === 'pos_cash';
      const total = created.order.total;
      const due = cash ? roundCash(total, shift.cashRoundingStep) : total;
      if (cash && body.expectedCashDue !== due) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: POS_TOTAL_CHANGED,
          message: 'The cash due changed since the ticket was built',
          total: total.toString(),
          cashDue: due.toString(),
        });
      }
      if (cash && due === 0n) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: CASH_ROUNDS_TO_ZERO,
          message: 'The total rounds to 0 in cash: take the payment by card',
        });
      }
      const cashRounding = due - total;
      const payment = await this.payments.recordCounterPayment(tx, {
        orderId: created.order.id,
        method: body.paymentMethod,
        amount: total,
        cashRounding,
        actor: user.id,
      });
      await this.shifts.recordPayment(tx, {
        shiftId: shift.id,
        paymentId: payment.id,
        orderId: created.order.id,
        method: cash ? 'cash' : 'card',
        amount: payment.amount,
        cashRounding,
        cashRoundingStep: shift.cashRoundingStep,
        userId: user.id,
      });
      await this.transitions.changeState(tx, created.order.id, 'sell', user.id);
      // Read again: the sale filled the costs of the lines.
      const sold = await this.orders.findPosSale(tx, key);
      return { view: sold!, payment };
    });
  }

  /**
   * The counter's catalog for a store: what the storefront sells and has a
   * price, with the store's availability. `403` / `404` as for a sale.
   */
  async products(
    user: AuthenticatedUser,
    locationId: string,
    query: {
      q?: string;
      kitType?: PosProduct['kitType'];
      limit: number;
      cursor?: string;
    },
  ): Promise<{ items: PosProduct[]; nextCursor: string | null }> {
    assertLocationAccess(user, locationId);
    if (!(await this.locations.isActiveStore(locationId))) {
      throw new NotFoundException('Store not found');
    }
    const page = toPage(await this.catalog.counterVariants(query), query.limit);
    const qty = await this.availability.available(
      page.items.map((v) => v.id),
      [locationId],
    );
    return {
      items: page.items.map((v) => ({
        variantId: v.id,
        productName: v.productName,
        label: v.label,
        sku: v.sku,
        unitPrice: v.price,
        kitType: v.kitType,
        availableQty: qty.get(v.id)?.get(locationId) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }
}
