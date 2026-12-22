import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { apiFailure } from '#/lib/api.server';
import { type BookErrorCode, bookErrorCode } from './address-book-logic';
import { CUSTOMER_TOKEN_HEADER } from './customer-cookie';
import {
  customerApi as api,
  dropCustomerToken,
  privateResponse,
  readCustomerToken,
} from './customer-session.server';

// Server functions of the customer's address book (IAM-06), used by the
// account page and the checkout. Same rules as `account.functions.ts`: the
// token stays in its cookie, a `401` clears it, every response is private.

export type SavedAddress = ApiSchemas['CustomerAddress'];
export type SavedRecipient = ApiSchemas['CustomerRecipient'];

export type AddressBook = {
  addresses: SavedAddress[];
  recipients: SavedRecipient[];
};

type Refused = { ok: false; error: BookErrorCode };
export type SaveAddressResult = { ok: true; entry: SavedAddress } | Refused;
export type SaveRecipientResult = { ok: true; entry: SavedRecipient } | Refused;
export type DeleteEntryResult = { ok: true } | Refused;

const signedOut: Refused = { ok: false, error: 'signed_out' };

/** The result for a refused write; throws when it is no refusal but a failure. */
function refused(path: string, status: number): Refused {
  const error = bookErrorCode(status);
  if (!error) throw apiFailure(path, status);
  if (error === 'signed_out') dropCustomerToken();
  return { ok: false, error };
}

/** Both lists, newest first; null for a guest or an ended session. */
export const getAddressBook = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AddressBook | null> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return null;
    const params = { header: { [CUSTOMER_TOKEN_HEADER]: token } };
    const [addresses, recipients] = await Promise.all([
      api().GET('/customers/me/addresses', { params }),
      api().GET('/customers/me/recipients', { params }),
    ]);
    if (
      addresses.response.status === 401 ||
      recipients.response.status === 401
    ) {
      dropCustomerToken();
      return null;
    }
    if (!addresses.data) {
      throw apiFailure('/customers/me/addresses', addresses.response.status);
    }
    if (!recipients.data) {
      throw apiFailure('/customers/me/recipients', recipients.response.status);
    }
    return {
      addresses: addresses.data.items,
      recipients: recipients.data.items,
    };
  },
);

const entryId = z.uuid();

/** Saves a new address, or replaces the one with `id`; an empty label is none. */
export const saveAddress = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: entryId.optional(),
      label: z.string().trim().max(100),
      address: z.string().trim().min(1).max(500),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    }),
  )
  .handler(async ({ data }): Promise<SaveAddressResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return signedOut;
    const { id, label, ...place } = data;
    const body = { ...place, label: label || null };
    const header = { [CUSTOMER_TOKEN_HEADER]: token };
    const { data: entry, response } = id
      ? await api().PUT('/customers/me/addresses/{id}', {
          params: { header, path: { id } },
          body,
        })
      : await api().POST('/customers/me/addresses', {
          params: { header },
          body,
        });
    if (entry) return { ok: true, entry };
    return refused('/customers/me/addresses', response.status);
  });

/** Saves a new recipient, or replaces the one with `id`. */
export const saveRecipient = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: entryId.optional(),
      name: z.string().trim().min(1).max(200),
      phone: z.string().trim().min(1).max(40),
    }),
  )
  .handler(async ({ data }): Promise<SaveRecipientResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return signedOut;
    const { id, ...body } = data;
    const header = { [CUSTOMER_TOKEN_HEADER]: token };
    const { data: entry, response } = id
      ? await api().PUT('/customers/me/recipients/{id}', {
          params: { header, path: { id } },
          body,
        })
      : await api().POST('/customers/me/recipients', {
          params: { header },
          body,
        });
    if (entry) return { ok: true, entry };
    return refused('/customers/me/recipients', response.status);
  });

const deleteInput = z.object({ id: entryId });

/** Deletes an address; one that is already gone counts as deleted. */
export const deleteAddress = createServerFn({ method: 'POST' })
  .validator(deleteInput)
  .handler(async ({ data }): Promise<DeleteEntryResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return signedOut;
    const { response } = await api().DELETE('/customers/me/addresses/{id}', {
      params: { header: { [CUSTOMER_TOKEN_HEADER]: token }, path: data },
    });
    if (response.ok || response.status === 404) return { ok: true };
    return refused('/customers/me/addresses', response.status);
  });

/** Deletes a recipient; one that is already gone counts as deleted. */
export const deleteRecipient = createServerFn({ method: 'POST' })
  .validator(deleteInput)
  .handler(async ({ data }): Promise<DeleteEntryResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return signedOut;
    const { response } = await api().DELETE('/customers/me/recipients/{id}', {
      params: { header: { [CUSTOMER_TOKEN_HEADER]: token }, path: data },
    });
    if (response.ok || response.status === 404) return { ok: true };
    return refused('/customers/me/recipients', response.status);
  });
