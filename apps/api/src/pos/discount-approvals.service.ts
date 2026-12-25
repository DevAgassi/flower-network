import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { AuthService } from '../identity/auth.service.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import {
  assertLocationAccess,
  canAccessLocation,
} from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import {
  type PosDiscountApprovalRow,
  posDiscountApprovals,
} from './pos.schema.js';

/** How long a manager's approval waits for its sale. */
export const APPROVAL_TTL_MINUTES = 10;

/** `code` of the `403` of a sale whose discount nobody allowed. */
export const DISCOUNT_OVER_LIMIT = 'discount_over_limit';
/** `code` of the `403` for a wrong email or password of the manager. */
export const APPROVER_NOT_RECOGNIZED = 'approver_not_recognized';
/** `code` of the `403` for a colleague who may not approve discounts here. */
export const APPROVER_NOT_ALLOWED = 'approver_not_allowed';

/**
 * Discounts above the limit (POS-06): a manager proves who they are on the
 * cashier's screen and allows one sale of this cashier at this store.
 */
@Injectable()
export class DiscountApprovals {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auth: AuthService,
    private readonly locations: LocationsService,
  ) {}

  /**
   * Checks the manager's email and password with the attempt limits of a
   * sign-in (`429`), opens no session. A wrong password is `403`, never
   * `401`: the session of the cashier is fine.
   */
  async approve(
    cashier: AuthenticatedUser,
    input: {
      locationId: string;
      email: string;
      password: string;
      percent: number;
    },
    ip: string,
  ): Promise<{ approval: PosDiscountApprovalRow; approverName: string }> {
    assertLocationAccess(cashier, input.locationId);
    if (!(await this.locations.isActiveStore(input.locationId))) {
      throw new NotFoundException('Store not found');
    }
    let approver: AuthenticatedUser;
    try {
      approver = await this.auth.identify(input.email, input.password, ip);
    } catch (err) {
      if (!(err instanceof UnauthorizedException)) throw err;
      throw forbidden(APPROVER_NOT_RECOGNIZED, 'Wrong email or password');
    }
    if (
      !approver.permissions.includes('pos:discount_any') ||
      !canAccessLocation(approver, input.locationId)
    ) {
      throw forbidden(
        APPROVER_NOT_ALLOWED,
        'This colleague may not approve discounts at this store',
      );
    }
    const approval = await this.grant(cashier.id, approver.id, input);
    return { approval, approverName: approver.name };
  }

  /** Stores the approval of a manager whose identity and rights are proven. */
  async grant(
    cashierId: string,
    approverId: string,
    input: { locationId: string; percent: number },
  ): Promise<PosDiscountApprovalRow> {
    const [approval] = await this.db
      .insert(posDiscountApprovals)
      .values({
        locationId: input.locationId,
        cashierId,
        approverId,
        maxPercent: input.percent,
        expiresAt: new Date(Date.now() + APPROVAL_TTL_MINUTES * 60_000),
      })
      .returning();
    return approval!;
  }

  /**
   * Who allowed this discount, for a sale in `tx`: nobody within the limit,
   * the cashier themselves with `pos:discount_any`, otherwise the manager of
   * the approval, which stays locked until `use` or the end of the
   * transaction. `403 discount_over_limit` without a valid approval.
   */
  async authorize(
    tx: Transaction,
    sale: {
      cashier: AuthenticatedUser;
      locationId: string;
      discountPercent: number;
      limitPercent: number;
      approvalId?: string;
    },
  ): Promise<{ approvedBy: string | null; approvalId: string | null }> {
    if (sale.discountPercent <= sale.limitPercent) {
      return { approvedBy: null, approvalId: null };
    }
    if (sale.cashier.permissions.includes('pos:discount_any')) {
      return { approvedBy: sale.cashier.id, approvalId: null };
    }
    const [approval] = sale.approvalId
      ? await tx
          .select()
          .from(posDiscountApprovals)
          .where(eq(posDiscountApprovals.id, sale.approvalId))
          .for('update')
      : [];
    if (
      !approval ||
      approval.orderId !== null ||
      approval.cashierId !== sale.cashier.id ||
      approval.locationId !== sale.locationId.toLowerCase() ||
      approval.maxPercent < sale.discountPercent ||
      approval.expiresAt <= new Date()
    ) {
      throw forbidden(
        DISCOUNT_OVER_LIMIT,
        sale.approvalId
          ? 'The approval is used, expired or given for another sale'
          : 'The discount is above the limit: a manager must approve it',
        {
          discountPercent: sale.discountPercent,
          limitPercent: sale.limitPercent,
        },
      );
    }
    return { approvedBy: approval.approverId, approvalId: approval.id };
  }

  /** Spends the approval locked by `authorize` on the order. */
  async use(
    tx: Transaction,
    approvalId: string,
    orderId: string,
  ): Promise<void> {
    await tx
      .update(posDiscountApprovals)
      .set({ orderId })
      .where(eq(posDiscountApprovals.id, approvalId));
  }
}

const forbidden = (code: string, message: string, details?: object) =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code,
    message,
    ...details,
  });
