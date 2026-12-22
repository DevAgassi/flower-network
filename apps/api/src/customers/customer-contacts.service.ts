import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import type { Transaction } from '../database/database.module.js';
import { Notifications } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AddressBookService } from './address-book.service.js';
import {
  ACCOUNTS_CONFLICT,
  type AddContactBody,
  CONTACT_KIND_TAKEN,
  type ContactAccessDto,
  type ContactKind,
  LAST_CONTACT,
  LINK_OF_OTHER_ACCOUNT,
  OTHER_ACCOUNT,
} from './customer-contacts.contract.js';
import { type CustomerLogin, CustomerLinks } from './customer-links.js';
import { AccountsMovedError, CustomerLocks } from './customer-locks.js';
import { CustomerParts } from './customer-parts.js';
import { CustomerSessionStore } from './customer-session.store.js';
import { type CustomerRow, customers } from './customers.schema.js';
import {
  assertRecentEmailSignIn,
  assertRecentSignIn,
  type CustomerSessionRef,
  forbidden,
} from './recent-sign-in.js';

type ContactChange = 'added' | 'joined' | 'removed';

/** The column of each kind of contact. */
const FIELD = { email: 'email', phone: 'verifiedPhone' } as const;
const otherKind = (kind: ContactKind): ContactKind =>
  kind === 'email' ? 'phone' : 'email';

function conflict(code: string, message: string): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code,
    message,
  });
}

/**
 * The second contact of an account and joining two accounts of one person
 * (IAM-09, ADR-17). A contact is added by two proofs in one request: a recent
 * session of the account and a link that this account sent to the contact.
 */
@Injectable()
export class CustomerContacts {
  private readonly logger = new Logger(CustomerContacts.name);

  constructor(
    private readonly links: CustomerLinks,
    private readonly sessions: CustomerSessionStore,
    private readonly addressBook: AddressBookService,
    private readonly locks: CustomerLocks,
    private readonly parts: CustomerParts,
    private readonly notifications: Notifications,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  /** What the session may change now, so the page can ask to sign in first. */
  async access(
    contacts: { email: string | null; verifiedPhone: string | null },
    sessionToken: string,
  ): Promise<ContactAccessDto> {
    const signedInBy = await this.sessions.recentSignIn(sessionToken);
    const both = contacts.email !== null && contacts.verifiedPhone !== null;
    return {
      canAdd: !both && signedInBy !== null,
      canRemove: both && signedInBy === 'email',
    };
  }

  /**
   * Adds the contact of the link to the account; with `join` also when it has
   * an account of its own, which then moves into this one. The link is spent
   * only by success, so every refusal can be answered and tried again.
   */
  async add(
    session: CustomerSessionRef,
    { token, join = false }: AddContactBody,
  ): Promise<CustomerRow> {
    const { customerId } = session;
    await assertRecentSignIn(this.sessions, session);
    const link = await this.links.peek(token);
    if (!link) throw new NotFoundException('Invalid or expired link');
    // Else somebody could send a link to their own mailbox and talk the owner
    // of an account into opening it there.
    if (link.addTo !== customerId) {
      throw forbidden(
        LINK_OF_OTHER_ACCOUNT,
        'This account did not ask for the link',
      );
    }

    const { customer, joinedId } = await this.locks.run((tx) =>
      this.attach(tx, session, link, token, join),
    );
    if (joinedId) {
      this.logger.log(`Customer ${joinedId} joined into ${customerId}`);
      // The account is gone, so the guard refuses these sessions anyway.
      await this.sessions.revokeAll(joinedId).catch((error: unknown) => {
        this.logger.warn(
          `Sessions of a joined customer stay: ${String(error)}`,
        );
      });
    }
    return customer;
  }

  /**
   * Removes a contact and ends the other sessions of the account. Only a
   * recent sign-in by the email may do it, for either kind. Removing a
   * missing contact only ends the sessions.
   */
  async remove(session: CustomerSessionRef, kind: ContactKind): Promise<void> {
    const { customerId, sessionToken } = session;
    await assertRecentEmailSignIn(this.sessions, session);
    await this.locks.run(async (tx) => {
      const [me] = await this.locks.lock(tx, [customerId]);
      if (!me) throw new UnauthorizedException('Sign in required');
      // Again under the lock: another session may have ended this one.
      await assertRecentEmailSignIn(this.sessions, session);
      if (me[FIELD[kind]] === null) return;
      if (me[FIELD[otherKind(kind)]] === null) {
        throw conflict(LAST_CONTACT, 'The only contact cannot be removed');
      }
      await tx
        .update(customers)
        .set({ [FIELD[kind]]: null })
        .where(eq(customers.id, customerId));
      await this.tellMailbox(tx, me, 'removed', kind);
      // Before the commit: a request of such a session that waits for the
      // lock must find it ended.
      await this.sessions.revokeOthers(customerId, sessionToken);
    });
    // And after it: a sign-in in between still saw the contact
    // (`CustomerAuthService.verify`). Repeating the request also ends them.
    await this.sessions.revokeOthers(customerId, sessionToken);
  }

  private async attach(
    tx: Transaction,
    session: CustomerSessionRef,
    login: CustomerLogin,
    token: string,
    join: boolean,
  ): Promise<{ customer: CustomerRow; joinedId: string | null }> {
    const { customerId } = session;
    const kind: ContactKind = 'email' in login ? 'email' : 'phone';
    const field = FIELD[kind];
    const value = 'email' in login ? login.email : login.phone;

    const [found] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers[field], value), ne(customers.id, customerId)));
    const locked = await this.locks.lock(
      tx,
      found ? [customerId, found.id] : [customerId],
      join ? found?.id : undefined,
    );
    const me = locked.find((row) => row.id === customerId);
    if (!me) throw new UnauthorizedException('Sign in required');
    // Again under the lock: removing a contact may have ended this session.
    await assertRecentSignIn(this.sessions, session);
    const other = locked.find((row) => row.id !== customerId);
    if (found && other?.[field] !== value) throw new AccountsMovedError();

    if (me[field] === value) {
      await this.spend(token);
      return { customer: me, joinedId: null };
    }
    if (me[field] !== null) {
      throw conflict(
        CONTACT_KIND_TAKEN,
        `The account already has another ${kind}`,
      );
    }
    if (other) {
      // Before the question about joining: agreeing to it would not help.
      if (other[FIELD[otherKind(kind)]] !== null) {
        throw conflict(
          ACCOUNTS_CONFLICT,
          'The other account has both contacts: remove one of them there first',
        );
      }
      if (!join) {
        throw conflict(OTHER_ACCOUNT, `This ${kind} has an account of its own`);
      }
      const move = { from: other.id, to: me.id };
      await this.addressBook.join(tx, move);
      await this.parts.move(tx, move);
      // Before the update: the contact is unique.
      await tx.delete(customers).where(eq(customers.id, other.id));
    }

    const [customer] = await tx
      .update(customers)
      .set({
        [field]: value,
        name: me.name ?? other?.name ?? null,
        // Like a new account by phone: its number is the contact phone.
        phone: me.phone ?? other?.phone ?? (kind === 'phone' ? value : null),
        locale: me.locale ?? other?.locale ?? null,
      })
      .where(eq(customers.id, me.id))
      .returning();
    await this.tellMailbox(tx, me, other ? 'joined' : 'added', kind);
    await this.spend(token);
    return { customer: customer!, joinedId: other?.id ?? null };
  }

  /**
   * Takes the link, last in the transaction: of two parallel requests with
   * one link the second finds it gone and rolls back.
   */
  private async spend(token: string): Promise<void> {
    if (!(await this.links.consume(token))) {
      throw new NotFoundException('Invalid or expired link');
    }
  }

  /**
   * Tells the mailbox the account had before the change. An account without
   * an email gets nothing: a message to a phone costs money, and this one
   * would go around the limits of the phone links.
   */
  private async tellMailbox(
    tx: Transaction,
    before: CustomerRow,
    change: ContactChange,
    contact: ContactKind,
  ): Promise<void> {
    if (before.email === null) return;
    const locale =
      before.locale ??
      (await this.settings.read(tx)).defaultLocale ??
      this.config.get('DEFAULT_LOCALE', { infer: true });
    const base = this.config.get('STOREFRONT_URL', { infer: true });
    await this.notifications.enqueue(tx, {
      template: 'customer.contact_changed',
      to: { email: before.email },
      locale,
      variables: { change, contact, url: `${base}/${locale}/account` },
    });
  }
}
