import { type Messages, exactLocale, resolveLocale } from '@flower/i18n';
import { createServerFn } from '@tanstack/react-start';
import {
  getCookie,
  getRequestHeader,
  setCookie,
} from '@tanstack/react-start/server';
import { z } from 'zod';
import { getServerEnv } from '#/env.server';
import { loadMessages } from './catalogs';

export const LOCALE_COOKIE = 'locale';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export interface I18nState {
  locale: string;
  locales: string[];
  messages: Messages;
  timeZone: string;
  /** Request time (ISO), so server and browser format relative dates alike. */
  now: string;
}

/**
 * Locale of the request: the `locale` cookie, then `Accept-Language`, then
 * the default. A customer's saved locale is added in front in IAM-03.
 */
export const getI18n = createServerFn({ method: 'GET' }).handler(
  async (): Promise<I18nState> => {
    const env = getServerEnv();
    const locale = resolveLocale(
      {
        candidates: [getCookie(LOCALE_COOKIE)],
        acceptLanguage: getRequestHeader('accept-language'),
      },
      { locales: env.LOCALES, defaultLocale: env.DEFAULT_LOCALE },
    );
    return {
      locale,
      locales: env.LOCALES,
      messages: await loadMessages(locale),
      timeZone: env.TIME_ZONE,
      now: new Date().toISOString(),
    };
  },
);

/** Remembers the visitor's language choice in a cookie. */
export const setLocale = createServerFn({ method: 'POST' })
  .validator(z.object({ locale: z.string().max(35) }))
  .handler(({ data }) => {
    const { LOCALES, NODE_ENV } = getServerEnv();
    const locale = exactLocale(data.locale, LOCALES);
    if (!locale) throw new Error('Unsupported locale');
    setCookie(LOCALE_COOKIE, locale, {
      path: '/',
      maxAge: ONE_YEAR_SECONDS,
      sameSite: 'lax',
      httpOnly: true,
      secure: NODE_ENV === 'production',
    });
  });
