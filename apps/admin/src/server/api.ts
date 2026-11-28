import { createApiClient } from '@flower/api-client';
import { redirect } from '@tanstack/react-router';
import {
  deleteCookie,
  getCookie,
  getRequestHeader,
  getRequestIP,
  setCookie,
} from '@tanstack/react-start/server';
import { getServerEnv } from '#/env.server';
import {
  forwardedFor,
  sessionCookieName,
  sessionCookieOptions,
} from './session';

// Server only: import from server function handlers and middleware, never from components.

/** Typed API client for the current request: X-Forwarded-For always, Bearer when a token is given. */
export function requestApi(token?: string) {
  const headers: Record<string, string> = {};
  const xff = forwardedFor(getRequestHeader('x-forwarded-for'), getRequestIP());
  if (xff) headers['X-Forwarded-For'] = xff;
  if (token) headers.Authorization = `Bearer ${token}`;
  return createApiClient(getServerEnv().API_URL, { headers });
}

export function readSessionToken(): string | undefined {
  return getCookie(sessionCookieName(getServerEnv().NODE_ENV));
}

export function saveSessionToken(token: string): void {
  const nodeEnv = getServerEnv().NODE_ENV;
  setCookie(sessionCookieName(nodeEnv), token, sessionCookieOptions(nodeEnv));
}

export function clearSessionToken(): void {
  // Same attributes as when set (a `__Host-` cookie is only accepted with Secure and Path=/),
  // or the browser keeps the cookie. maxAge is dropped: deleteCookie expires it.
  const nodeEnv = getServerEnv().NODE_ENV;
  const { maxAge: _maxAge, ...attributes } = sessionCookieOptions(nodeEnv);
  deleteCookie(sessionCookieName(nodeEnv), attributes);
}

/** 401 from the API: the session is gone (expired, signed out, user disabled) — forget it and go to sign-in. */
export function onUnauthorized(response: Response): void {
  if (response.status === 401) {
    clearSessionToken();
    throw redirect({ to: '/login' });
  }
}
