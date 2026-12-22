import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  MAX_SAVED_ENTRIES,
  type SaveAddressBody,
  type SaveRecipientBody,
} from './address-book.contract.js';
import { sameAddress, sameRecipient } from './address-book-match.js';
import { ADDRESS_BOOK_FULL } from './customer-contacts.contract.js';
import {
  type CustomerAddressRow,
  customerAddresses,
  type CustomerRecipientRow,
  customerRecipients,
  customers,
} from './customers.schema.js';

/**
 * Saved delivery addresses and recipients of a customer (IAM-06). Every
 * method takes the customer's id and touches only that customer's rows; an
 * entry of somebody else is `404`, like an unknown one.
 */
@Injectable()
export class AddressBookService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Newest first; never more than `MAX_SAVED_ENTRIES`. */
  async listAddresses(
    customerId: string,
    db: Database | Transaction = this.db,
  ): Promise<CustomerAddressRow[]> {
    return db
      .select()
      .from(customerAddresses)
      .where(eq(customerAddresses.customerId, customerId))
      .orderBy(desc(customerAddresses.id));
  }

  /**
   * Saves an address. The same text and point already saved: that entry is
   * returned, with the new label when one is given. `409` when the list is full.
   */
  async addAddress(
    customerId: string,
    body: SaveAddressBody,
  ): Promise<CustomerAddressRow> {
    return this.db.transaction(async (tx) => {
      await this.lockCustomer(tx, customerId);
      const saved = await this.listAddresses(customerId, tx);
      const same = saved.find((row) => sameAddress(row, body));
      let count = saved.length;
      if (same) {
        if (!body.label || body.label === same.label) return same;
        const [renamed] = await tx
          .update(customerAddresses)
          .set({ label: body.label })
          .where(eq(customerAddresses.id, same.id))
          .returning();
        if (renamed) return renamed;
        // Deleted in parallel (a delete takes no customer lock): save it anew.
        count -= 1;
      }
      assertRoom(count, 'addresses');
      const [row] = await tx
        .insert(customerAddresses)
        .values({ customerId, ...addressValues(body) })
        .returning();
      return row!;
    });
  }

  async replaceAddress(
    customerId: string,
    id: string,
    body: SaveAddressBody,
  ): Promise<CustomerAddressRow> {
    const [row] = await this.db
      .update(customerAddresses)
      .set(addressValues(body))
      .where(
        and(
          eq(customerAddresses.id, id),
          eq(customerAddresses.customerId, customerId),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Address not found');
    return row;
  }

  async deleteAddress(customerId: string, id: string): Promise<void> {
    const deleted = await this.db
      .delete(customerAddresses)
      .where(
        and(
          eq(customerAddresses.id, id),
          eq(customerAddresses.customerId, customerId),
        ),
      )
      .returning({ id: customerAddresses.id });
    if (!deleted.length) throw new NotFoundException('Address not found');
  }

  /** Newest first; never more than `MAX_SAVED_ENTRIES`. */
  async listRecipients(
    customerId: string,
    db: Database | Transaction = this.db,
  ): Promise<CustomerRecipientRow[]> {
    return db
      .select()
      .from(customerRecipients)
      .where(eq(customerRecipients.customerId, customerId))
      .orderBy(desc(customerRecipients.id));
  }

  /**
   * Saves a recipient. The same name and phone already saved: that entry is
   * returned unchanged. `409` when the list is full.
   */
  async addRecipient(
    customerId: string,
    body: SaveRecipientBody,
  ): Promise<CustomerRecipientRow> {
    return this.db.transaction(async (tx) => {
      await this.lockCustomer(tx, customerId);
      const saved = await this.listRecipients(customerId, tx);
      const same = saved.find((row) => sameRecipient(row, body));
      if (same) return same;
      assertRoom(saved.length, 'recipients');
      const [row] = await tx
        .insert(customerRecipients)
        .values({ customerId, name: body.name, phone: body.phone })
        .returning();
      return row!;
    });
  }

  async replaceRecipient(
    customerId: string,
    id: string,
    body: SaveRecipientBody,
  ): Promise<CustomerRecipientRow> {
    const [row] = await this.db
      .update(customerRecipients)
      .set({ name: body.name, phone: body.phone })
      .where(
        and(
          eq(customerRecipients.id, id),
          eq(customerRecipients.customerId, customerId),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Recipient not found');
    return row;
  }

  async deleteRecipient(customerId: string, id: string): Promise<void> {
    const deleted = await this.db
      .delete(customerRecipients)
      .where(
        and(
          eq(customerRecipients.id, id),
          eq(customerRecipients.customerId, customerId),
        ),
      )
      .returning({ id: customerRecipients.id });
    if (!deleted.length) throw new NotFoundException('Recipient not found');
  }

  /**
   * Moves the entries of `from` into the book of `to` (IAM-09), leaving out
   * the ones it already has; those go with the account `from`. A duplicate
   * gives its label to an entry without one. `409` when a joined list would
   * pass the limit: nothing is dropped silently. The caller has locked both
   * customers, so nothing is added meanwhile.
   */
  async join(
    tx: Transaction,
    { from, to }: { from: string; to: string },
  ): Promise<void> {
    const addresses = await this.listAddresses(to, tx);
    const newAddresses: string[] = [];
    for (const row of await this.listAddresses(from, tx)) {
      const same = addresses.find((mine) => sameAddress(mine, row));
      if (!same) {
        newAddresses.push(row.id);
      } else if (row.label && !same.label) {
        await tx
          .update(customerAddresses)
          .set({ label: row.label })
          .where(eq(customerAddresses.id, same.id));
      }
    }
    const recipients = await this.listRecipients(to, tx);
    const newRecipients = (await this.listRecipients(from, tx))
      .filter((row) => !recipients.some((mine) => sameRecipient(mine, row)))
      .map((row) => row.id);
    if (
      addresses.length + newAddresses.length > MAX_SAVED_ENTRIES ||
      recipients.length + newRecipients.length > MAX_SAVED_ENTRIES
    ) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: ADDRESS_BOOK_FULL,
        message: `Together the accounts have more than ${MAX_SAVED_ENTRIES} saved addresses or recipients`,
      });
    }
    if (newAddresses.length) {
      await tx
        .update(customerAddresses)
        .set({ customerId: to })
        .where(inArray(customerAddresses.id, newAddresses));
    }
    if (newRecipients.length) {
      await tx
        .update(customerRecipients)
        .set({ customerId: to })
        .where(inArray(customerRecipients.id, newRecipients));
    }
  }

  /**
   * Serializes the additions of one customer, so that the duplicate check and
   * the count hold until the commit. `NO KEY UPDATE`, not `UPDATE`: an order
   * being placed holds a `KEY SHARE` lock on the customer (its foreign key)
   * and the two must not wait for each other.
   */
  private async lockCustomer(tx: Transaction, id: string): Promise<void> {
    const [row] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, id))
      .for('no key update');
    // Deleted between the guard and here: answer like a gone session.
    if (!row) throw new UnauthorizedException('Sign in required');
  }
}

/** Every column of the entry: a missing label clears it. */
function addressValues(body: SaveAddressBody) {
  return {
    label: body.label ?? null,
    address: body.address,
    latitude: body.latitude,
    longitude: body.longitude,
  };
}

function assertRoom(count: number, what: string): void {
  if (count >= MAX_SAVED_ENTRIES) {
    throw new ConflictException(`At most ${MAX_SAVED_ENTRIES} saved ${what}`);
  }
}
