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
import { isApiUnavailable } from '#/lib/api.server';
import { loadMessages } from './catalogs';
import { getNetworkSettings } from './network-settings';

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
  /** Country of the network, ISO 3166-1 alpha-2 (settings). */
  country: string;
  /** Locale of the pages that name none (`x-default`), and of the `/` redirect without a preference. */
  defaultLocale: string;
  /** Public origin of the storefront, without a trailing slash (SITE_URL). */
  siteUrl: string;
  /** Request time (ISO), so server and browser format relative dates alike. */
  now: string;
}

/** Network default language; `DEFAULT_LOCALE` when the API is unavailable and nothing is cached. */
async function networkDefaultLocale(): Promise<string> {
  const env = getServerEnv();
  try {
    const settings = await getNetworkSettings();
    return pickDefaultLocale(
      settings.defaultLocale,
      env.LOCALES,
      env.DEFAULT_LOCALE,
    );
  } catch (error) {
    // The API is down and nothing is cached: the next step of the chain.
    if (!isApiUnavailable(error)) throw error;
    return pickDefaultLocale(null, env.LOCALES, env.DEFAULT_LOCALE);
  }
}

/**
 * Locale the visitor prefers, for the redirect of `/`: the `locale` cookie,
 * then `Accept-Language`, then the network default language (settings) when
 * the web app deploys it (skipped while the API is unavailable), then
 * `DEFAULT_LOCALE`. A customer's saved locale is
 * added in front in IAM-03.
 */
export const getPreferredLocale = createServerFn({ method: 'GET' }).handler(
  async (): Promise<string> =>
    resolveLocale(
      {
        candidates: [getCookie(LOCALE_COOKIE)],
        acceptLanguage: getRequestHeader('accept-language'),
      },
      {
        locales: getServerEnv().LOCALES,
        defaultLocale: await networkDefaultLocale(),
      },
    ),
);

/**
 * Everything a page in the URL locale needs (STF-01): the locale is the first
 * path segment, so the page never depends on the cookie or `Accept-Language`.
 * Null when the segment is not one of LOCALES exactly as spelled there.
 */
export const getI18n = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: z.string().max(35) }))
  .handler(async ({ data }): Promise<I18nState | null> => {
    const env = getServerEnv();
    const locale = exactLocale(data.locale, env.LOCALES);
    if (locale !== data.locale) return null;
    const settings = await getNetworkSettings();
    return {
      locale,
      locales: env.LOCALES,
      messages: await loadMessages(locale),
      timeZone: settings.timeZone,
      currency: settings.currency,
      country: settings.country,
      defaultLocale: await networkDefaultLocale(),
      siteUrl: env.SITE_URL,
      now: new Date().toISOString(),
    };
  });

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
