import { type ApiSchemas } from '@flower/api-client';
import { exactLocale } from '@flower/i18n';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { getServerEnv } from '#/env.server';
import { moneyFormatter } from '#/i18n/money.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import {
  type AuthErrorCode,
  authErrorCode,
  safeRedirectPath,
} from './account-logic';
import { CUSTOMER_TOKEN_HEADER } from './customer-cookie';
import {
  customerApi as api,
  dropCustomerToken,
  privateResponse,
  readCustomerToken,
  storeCustomerToken,
} from './customer-session.server';

// Server functions of the customer account (IAM-03). The session token lives
// in the httpOnly cookie `flower_customer`, is read and written only here (and
// in the checkout's `placeOrder`) and never returned to the client. A `401`
// from the API clears the cookie. Every response is private.

export type { AuthErrorCode } from './account-logic';
export type CustomerView = ApiSchemas['Customer'];

export type AuthResult = { ok: true } | { ok: false; error: AuthErrorCode };

export type MyOrderView = {
  number: string;
  token: string;
  state: ApiSchemas['CustomerOrder']['state'];
  paymentState: ApiSchemas['CustomerOrder']['paymentState'];
  method: ApiSchemas['CustomerOrder']['method'];
  totalText: string;
  placedAtText: string;
};

export type MyOrdersResult =
  | { status: 'ok'; items: MyOrderView[]; nextCursor: string | null }
  | { status: 'signed_out' };

const localeInput = z.object({ locale: z.string().max(35) });

function failed(path: string, status: number): Error {
  return new Error(`API ${path} responded ${status}`);
}

function headers(token: string) {
  return { [CUSTOMER_TOKEN_HEADER]: token };
}

/** Sends a one-time sign-in link to the email. */
export const requestLink = createServerFn({ method: 'POST' })
  .validator(
    localeInput.extend({
      email: z.string().trim().min(3).max(254),
      returnTo: z.string().max(2000).optional(),
    }),
  )
  .handler(async ({ data }): Promise<AuthResult> => {
    privateResponse();
    const { response } = await api().POST('/customer-auth/link', {
      body: {
        email: data.email,
        locale: data.locale,
        // Sanitized again: the API accepts only a same-site path.
        returnTo: safeRedirectPath(data.returnTo) ?? undefined,
      },
    });
    if (response.status === 202) return { ok: true };
    const error = authErrorCode(response.status);
    if (error === 'unknown')
      throw failed('/customer-auth/link', response.status);
    return { ok: false, error };
  });

export type ConfirmResult =
  { ok: true; returnTo: string | null } | { ok: false; error: AuthErrorCode };

/** Spends the link token; on success keeps the session token in the cookie. */
export const confirmLink = createServerFn({ method: 'POST' })
  .validator(z.object({ token: z.string().trim().min(1).max(100) }))
  .handler(async ({ data }): Promise<ConfirmResult> => {
    privateResponse();
    const { data: session, response } = await api().POST(
      '/customer-auth/verify',
      { body: { token: data.token } },
    );
    if (session) {
      storeCustomerToken(session.token);
      return { ok: true, returnTo: safeRedirectPath(session.returnTo) };
    }
    const error = authErrorCode(response.status);
    if (error === 'unknown') {
      throw failed('/customer-auth/verify', response.status);
    }
    return { ok: false, error };
  });

/** The signed-in customer; null without a cookie or when the session ended (the cookie is then cleared). */
export const getCustomer = createServerFn({ method: 'GET' }).handler(
  async (): Promise<CustomerView | null> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return null;
    const { data, response } = await api().GET('/customers/me', {
      params: { header: headers(token) },
    });
    if (response.status === 401) {
      dropCustomerToken();
      return null;
    }
    if (!data) throw failed('/customers/me', response.status);
    return data;
  },
);

export type ProfileResult =
  | { ok: true; customer: CustomerView }
  | { ok: false; error: 'signed_out' | 'invalid' };

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value === '' ? null : value));

/** Updates name, phone and language; an empty text clears the field. */
export const updateProfile = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      name: optionalText(200),
      phone: optionalText(40),
      locale: z.string().trim().max(35).nullable(),
    }),
  )
  .handler(async ({ data }): Promise<ProfileResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return { ok: false, error: 'signed_out' };
    const { data: customer, response } = await api().PATCH('/customers/me', {
      params: { header: headers(token) },
      body: { name: data.name, phone: data.phone, locale: data.locale || null },
    });
    if (customer) return { ok: true, customer };
    if (response.status === 401) {
      dropCustomerToken();
      return { ok: false, error: 'signed_out' };
    }
    if (response.status === 400) return { ok: false, error: 'invalid' };
    throw failed('/customers/me', response.status);
  });

/** Ends the session; the cookie is cleared even when the API call fails. */
export const signOut = createServerFn({ method: 'POST' }).handler(
  async (): Promise<void> => {
    privateResponse();
    const token = readCustomerToken();
    dropCustomerToken();
    if (!token) return;
    await api().POST('/customer-auth/logout', {
      params: { header: headers(token) },
    });
  },
);

/** Deletes the account (orders stay as guest orders) and clears the cookie. */
export const deleteAccount = createServerFn({ method: 'POST' }).handler(
  async (): Promise<void> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return;
    const { response } = await api().DELETE('/customers/me', {
      params: { header: headers(token) },
    });
    if (response.status === 401 || response.ok) {
      dropCustomerToken();
      return;
    }
    throw failed('/customers/me', response.status);
  },
);

/** One page of the customer's orders, newest first; money and dates are formatted here. */
export const listMyOrders = createServerFn({ method: 'GET' })
  .validator(localeInput.extend({ cursor: z.uuid().optional() }))
  .handler(async ({ data }): Promise<MyOrdersResult> => {
    privateResponse();
    const token = readCustomerToken();
    if (!token) return { status: 'signed_out' };
    const { data: page, response } = await api().GET('/orders/mine', {
      params: {
        header: headers(token),
        query: { limit: 20, ...(data.cursor ? { cursor: data.cursor } : {}) },
      },
    });
    if (response.status === 401) {
      dropCustomerToken();
      return { status: 'signed_out' };
    }
    if (!page) throw failed('/orders/mine', response.status);
    const env = getServerEnv();
    const tag = exactLocale(data.locale, env.LOCALES) ?? env.DEFAULT_LOCALE;
    const [format, settings] = await Promise.all([
      moneyFormatter(data.locale),
      getNetworkSettings(),
    ]);
    const date = new Intl.DateTimeFormat(tag, {
      timeZone: settings.timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    return {
      status: 'ok',
      nextCursor: page.nextCursor,
      items: page.items.map((order) => ({
        number: order.number,
        token: order.token,
        state: order.state,
        paymentState: order.paymentState,
        method: order.method,
        totalText: format(order.total),
        placedAtText: date.format(new Date(order.placedAt)),
      })),
    };
  });
