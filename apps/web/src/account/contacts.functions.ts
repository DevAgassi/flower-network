import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { apiFailure } from '#/lib/api.server';
import { type ContactErrorCode, contactErrorCode } from './contacts-logic';
import { CUSTOMER_TOKEN_HEADER } from './customer-cookie';
import {
  customerApi as api,
  dropCustomerToken,
  privateResponse,
  readCustomerToken,
} from './customer-session.server';

// Server functions of the sign-in contacts (IAM-09). Same rules as
// `account.functions.ts`: the token stays in its cookie, a `401` clears it,
// every response is private.

export type ContactAccess = ApiSchemas['CustomerContactAccess'];
export type ContactResult =
  { ok: true } | { ok: false; error: ContactErrorCode };

const signedOut: ContactResult = { ok: false, error: 'signed_out' };

function refused(
  path: string,
  status: number,
  code: string | undefined,
): ContactResult {
  const error = contactErrorCode(status, code);
  if (!error) throw apiFailure(path, status);
  if (error === 'signed_out') dropCustomerToken();
  return { ok: false, error };
}

/** What this session may change now; null for a guest or an ended session. */
export const getContactAccess = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ContactAccess | null> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return null;
    const { data, response } = await api().GET('/customers/me/contacts', {
      params: { header: { [CUSTOMER_TOKEN_HEADER]: token } },
    });
    if (response.status === 401) {
      dropCustomerToken();
      return null;
    }
    if (!data) throw apiFailure('/customers/me/contacts', response.status);
    return data;
  },
);

/** Adds the contact of a link to the signed-in account; `join` agrees to join its own account. */
export const addContact = createServerFn({ method: 'POST' })
  .validator(
    z.object({ token: z.string().trim().min(1).max(100), join: z.boolean() }),
  )
  .handler(async ({ data }): Promise<ContactResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return signedOut;
    const {
      data: customer,
      error,
      response,
    } = await api().POST('/customers/me/contacts', {
      params: { header: { [CUSTOMER_TOKEN_HEADER]: token } },
      body: data,
    });
    if (customer) return { ok: true };
    return refused('/customers/me/contacts', response.status, error?.code);
  });

export const removeContact = createServerFn({ method: 'POST' })
  .validator(z.object({ kind: z.enum(['email', 'phone']) }))
  .handler(async ({ data }): Promise<ContactResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return signedOut;
    const { error, response } = await api().DELETE(
      '/customers/me/contacts/{kind}',
      {
        params: {
          header: { [CUSTOMER_TOKEN_HEADER]: token },
          path: { kind: data.kind },
        },
      },
    );
    if (response.ok) return { ok: true };
    return refused(
      '/customers/me/contacts/{kind}',
      response.status,
      error?.code,
    );
  });
