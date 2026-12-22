import { exactLocale } from '@flower/i18n';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { toPage } from '../openapi/pagination.contract.js';
import type { CustomerLogin } from './customer-links.js';
import { CustomerLocks } from './customer-locks.js';
import { customerSearchCondition } from './customer-search.js';
import { CustomerSessionStore } from './customer-session.store.js';
import type { UpdateCustomerBody } from './customers.contract.js';
import { type CustomerRow, customers } from './customers.schema.js';
import {
  assertRecentEmailSignIn,
  type CustomerSessionRef,
} from './recent-sign-in.js';

/** The customers table: sign-in upsert, profile, deletion. */
@Injectable()
export class CustomersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly sessions: CustomerSessionStore,
    private readonly locks: CustomerLocks,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Customers, newest first (UUIDv7 keyset). Other modules read customers
   * only through this service, never from the table.
   */
  async list(query: {
    limit: number;
    cursor?: string;
    q?: string;
  }): Promise<{ items: CustomerRow[]; nextCursor: string | null }> {
    const rows = await this.db
      .select()
      .from(customers)
      .where(
        and(
          query.q ? customerSearchCondition(query.q) : undefined,
          query.cursor ? lt(customers.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(customers.id))
      .limit(query.limit + 1);
    return toPage(rows, query.limit);
  }

  /** One customer or undefined; the read method other modules use. */
  async find(id: string): Promise<CustomerRow | undefined> {
    const [row] = await this.db
      .select()
      .from(customers)
      .where(eq(customers.id, id));
    return row;
  }

  /**
   * Keeps the account from being deleted until `tx` ends; false when it is
   * gone. For a transaction that writes a row of another module that belongs
   * to the customer (a cart, an order): called first, before any lock on such
   * a row, because deleting the account locks in the same order (the customer,
   * then its rows; `CustomerLocks`). `KEY SHARE` blocks only the deletion and
   * a change of the contacts, not a profile change or another holder.
   */
  async hold(tx: Transaction, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, id))
      .for('key share');
    return rows.length > 0;
  }

  /**
   * The customer of a verified email or phone, created on the first sign-in;
   * the sign-in time is set either way. A new account by phone also gets the
   * number as its contact phone, which the customer may change later.
   */
  async signIn(login: CustomerLogin): Promise<CustomerRow> {
    const byEmail = 'email' in login;
    const [row] = await this.db
      .insert(customers)
      .values({
        ...(byEmail
          ? { email: login.email }
          : { verifiedPhone: login.phone, phone: login.phone }),
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: byEmail ? customers.email : customers.verifiedPhone,
        set: { lastLoginAt: sql`now()` },
      })
      .returning();
    return row!;
  }

  /**
   * Whether the login still belongs to the account: a contact can be removed
   * or its account joined into another one at any moment (IAM-09).
   */
  async hasLogin(id: string, login: CustomerLogin): Promise<boolean> {
    const rows = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.id, id),
          'email' in login
            ? eq(customers.email, login.email)
            : eq(customers.verifiedPhone, login.phone),
        ),
      );
    return rows.length > 0;
  }

  /** `400` for a locale outside LOCALES; stored as written there. */
  async update(id: string, body: UpdateCustomerBody): Promise<CustomerRow> {
    let locale: string | null | undefined;
    if (body.locale !== undefined) {
      locale = null;
      if (body.locale !== null) {
        const supported = this.config.get('LOCALES', { infer: true });
        const exact = exactLocale(body.locale, supported);
        if (!exact) {
          throw new BadRequestException(
            `Unsupported locale; supported: ${supported.join(', ')}`,
          );
        }
        locale = exact;
      }
    }
    const changes = {
      name: body.name,
      phone: body.phone,
      locale,
    };
    const hasChanges = Object.values(changes).some((v) => v !== undefined);
    if (!hasChanges) {
      const current = await this.find(id);
      if (!current) throw new NotFoundException('Customer not found');
      return current;
    }
    const [row] = await this.db
      .update(customers)
      .set(changes)
      .where(eq(customers.id, id))
      .returning();
    if (!row) throw new NotFoundException('Customer not found');
    return row;
  }

  /**
   * Deletes the account and ends its sessions. Its address book and cart go
   * with it (foreign keys); the customer's orders stay as guest orders
   * (`orders.customer_id` is set to null by the foreign key). An account with
   * both contacts needs a recent sign-in by the email, like removing one of
   * them (IAM-09).
   */
  async delete(session: CustomerSessionRef): Promise<void> {
    const { customerId, sessionToken } = session;
    await this.locks.run(async (tx) => {
      const [me] = await this.locks.lock(tx, [customerId], customerId);
      // Removing a contact may have ended this session while it waited.
      if (!me || !(await this.sessions.resolve(sessionToken))) {
        throw new UnauthorizedException('Sign in required');
      }
      if (me.email !== null && me.verifiedPhone !== null) {
        await assertRecentEmailSignIn(this.sessions, session);
      }
      await tx.delete(customers).where(eq(customers.id, customerId));
    });
    await this.sessions.revokeAll(customerId);
  }
}
