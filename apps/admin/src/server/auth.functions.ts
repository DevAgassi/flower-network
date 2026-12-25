import {
  type Messages,
  exactLocale,
  pickDefaultLocale,
  resolveLocale,
} from '@flower/i18n';
import { createServerFn } from '@tanstack/react-start';
import {
  getCookie,
  getRequestHeader,
  setCookie,
} from '@tanstack/react-start/server';
import { z } from 'zod';
import { getServerEnv } from '#/env.server';
import { loadMessages } from '#/i18n/catalogs';
import { type SetupStep, setupStep } from '#/setup/step';
import type { StaffUser } from '#/staff/permissions';
import {
  clearSessionToken,
  onUnauthorized,
  readSessionToken,
  requestApi,
  saveSessionToken,
} from './api';
import { authMiddleware } from './auth-middleware';
import { getNetworkSettings } from './network-settings';
import { ownerExists } from './setup-state';

export const LOCALE_COOKIE = 'locale';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export interface I18nState {
  locale: string;
  locales: string[];
  messages: Messages;
  /** Network time zone (settings). */
  timeZone: string;
  /** Network currency, ISO 4217 (settings). */
  currency: string;
  /** Request time (ISO), so every screen formats relative dates alike. */
  now: string;
}

export interface SessionState {
  /** The signed-in user; null without a valid session. */
  me: StaffUser | null;
  /** The step of the first-run setup this visitor has to do; null = none. */
  setup: SetupStep | null;
  /** The seed never runs in production, so the setup does not offer it there. */
  demoData: boolean;
  i18n: I18nState;
}

/**
 * Who is signed in and in which language. A 401 from the API clears the cookie
 * (me = null); an unreachable API throws, and the route shows a retry screen.
 * The token never leaves the server.
 */
export const getSession = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SessionState> => {
    const env = getServerEnv();
    let me: StaffUser | null = null;
    const token = readSessionToken();
    if (token) {
      const { data, response } = await requestApi(token).GET('/auth/me');
      if (response.status === 401) clearSessionToken();
      else if (data) me = data;
      else throw new Error(`API responded ${response.status}`);
    }
    const settings = await getNetworkSettings();
    const locale = resolveLocale(
      {
        candidates: [me?.locale ?? undefined, getCookie(LOCALE_COOKIE)],
        acceptLanguage: getRequestHeader('accept-language'),
      },
      {
        locales: env.LOCALES,
        defaultLocale: pickDefaultLocale(
          settings.defaultLocale,
          env.LOCALES,
          env.DEFAULT_LOCALE,
        ),
      },
    );
    return {
      me,
      setup: setupStep({
        me,
        ownerExists: me !== null || (await ownerExists()),
        configuredAt: settings.configuredAt,
      }),
      demoData: env.NODE_ENV !== 'production',
      i18n: {
        locale,
        locales: env.LOCALES,
        messages: await loadMessages(locale),
        timeZone: settings.timeZone,
        currency: settings.currency,
        now: new Date().toISOString(),
      },
    };
  },
);

export type LoginResult =
  | { ok: true }
  | {
      ok: false;
      error: 'invalidCredentials' | 'tooManyAttempts' | 'unavailable';
    };

/** Signs in; stores the token in the cookie and returns neither it nor the user. */
export const login = createServerFn({ method: 'POST' })
  // Loose on purpose: the API validates, and its 400 shows as "wrong email or
  // password" instead of a failed call ("unavailable").
  .validator(
    z.object({
      email: z.string().max(1000),
      password: z.string().max(1000),
    }),
  )
  .handler(async ({ data }): Promise<LoginResult> => {
    try {
      const { data: body, response } = await requestApi().POST('/auth/login', {
        body: data,
      });
      if (body) {
        saveSessionToken(body.token);
        return { ok: true };
      }
      if (response.status === 429) {
        return { ok: false, error: 'tooManyAttempts' };
      }
      if (response.status === 400 || response.status === 401) {
        return { ok: false, error: 'invalidCredentials' };
      }
      return { ok: false, error: 'unavailable' };
    } catch {
      return { ok: false, error: 'unavailable' };
    }
  });

export type ChangePasswordResult =
  | { ok: true }
  | {
      ok: false;
      error: 'wrongPassword' | 'invalid' | 'tooManyAttempts' | 'unavailable';
    };

/**
 * Replaces the user's own password. The API ends all their sessions and
 * answers a new one, whose token takes the place of the old in the cookie.
 */
export const changePassword = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  // Loose on purpose, like `login`: the API validates and its 400 is shown.
  .validator(
    z.object({
      currentPassword: z.string().max(1000),
      newPassword: z.string().max(1000),
    }),
  )
  .handler(async ({ context, data }): Promise<ChangePasswordResult> => {
    const { data: body, response } = await context.api.POST(
      '/auth/me/password',
      { body: data },
    );
    if (body) {
      saveSessionToken(body.token);
      return { ok: true };
    }
    onUnauthorized(response);
    switch (response.status) {
      case 400:
        return { ok: false, error: 'invalid' };
      case 403:
        return { ok: false, error: 'wrongPassword' };
      case 429:
        return { ok: false, error: 'tooManyAttempts' };
      default:
        return { ok: false, error: 'unavailable' };
    }
  });

/** Ends the API session (errors ignored) and forgets the cookie. */
export const logout = createServerFn({ method: 'POST' }).handler(
  async (): Promise<void> => {
    const token = readSessionToken();
    if (token) {
      try {
        await requestApi(token).POST('/auth/logout');
      } catch {
        // The cookie is dropped anyway; the API session expires on its own.
      }
    }
    clearSessionToken();
  },
);

/** Remembers the language in the `locale` cookie and, when signed in, in the user's profile. */
export const setLocale = createServerFn({ method: 'POST' })
  .validator(z.object({ locale: z.string().max(35) }))
  .handler(async ({ data }): Promise<void> => {
    const { LOCALES, NODE_ENV } = getServerEnv();
    const locale = exactLocale(data.locale, LOCALES);
    if (!locale) throw new Response('Unsupported locale', { status: 400 });
    setCookie(LOCALE_COOKIE, locale, {
      path: '/',
      maxAge: ONE_YEAR_SECONDS,
      sameSite: 'lax',
      httpOnly: true,
      secure: NODE_ENV === 'production',
    });
    const token = readSessionToken();
    if (token) {
      const { response } = await requestApi(token).PATCH('/auth/me', {
        body: { locale },
      });
      onUnauthorized(response);
    }
  });
