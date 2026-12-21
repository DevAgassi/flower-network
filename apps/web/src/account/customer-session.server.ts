import { visitorApi } from '#/lib/visitor-api.server';
import {
  deleteCookie,
  getCookie,
  setCookie,
  setResponseHeader,
} from '@tanstack/react-start/server';
import { getServerEnv } from '#/env.server';
import { CUSTOMER_COOKIE, customerCookieOptions } from './customer-cookie';

// Server only: shared by the account and checkout server functions. Never
// re-export from a `*.functions.ts` file (the client build would pull env.server).

/** Typed API client for the current request (see `visitorApi`). */
export function customerApi() {
  return visitorApi();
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
