import { createApiClient } from '@flower/api-client';
import {
  deleteCookie,
  getCookie,
  getRequestHeader,
  getRequestIP,
  setCookie,
  setResponseHeader,
} from '@tanstack/react-start/server';
import { getServerEnv } from '#/env.server';
import { CUSTOMER_COOKIE, customerCookieOptions } from './customer-cookie';
import { forwardedFor } from './forwarded-for';

// Server only: shared by the account and checkout server functions. Never
// re-export from a `*.functions.ts` file (the client build would pull env.server).

/**
 * Typed API client for the current request. Always sends X-Forwarded-For: the
 * API sees the real client address (logs, metrics), not the storefront
 * server's.
 */
export function customerApi() {
  const headers: Record<string, string> = {};
  const xff = forwardedFor(getRequestHeader('x-forwarded-for'), getRequestIP());
  if (xff) headers['X-Forwarded-For'] = xff;
  return createApiClient(getServerEnv().API_URL, { headers });
}

export function privateResponse(): void {
  setResponseHeader('Cache-Control', 'private, no-store');
}

export function readCustomerToken(): string | undefined {
  return getCookie(CUSTOMER_COOKIE) || undefined;
}

export function storeCustomerToken(token: string): void {
  setCookie(
    CUSTOMER_COOKIE,
    token,
    customerCookieOptions(getServerEnv().SITE_URL),
  );
}

export function dropCustomerToken(): void {
  deleteCookie(CUSTOMER_COOKIE, { path: '/' });
}
