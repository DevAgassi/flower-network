import { getRouteApi } from '@tanstack/react-router';
import { createTranslator } from 'use-intl/core';
import type { FooterContent } from '#/content/content.functions';
import type { I18nState } from '#/i18n/i18n.functions';
import type { EnglishMessages } from '#/i18n/messages';
import type { SiteContext } from '#/seo/seo';
import type { StoreOption, Taxonomy } from './catalog.functions';

/** Loader data of the `/$locale` layout: what every page of a locale shares. */
export interface LocaleData extends I18nState {
  /** Category trees in the page locale, for navigation and category URLs. */
  taxonomies: Taxonomy[];
  /** Active stores: the store picker of the header and the stores page. */
  stores: StoreOption[];
  /** What the footer links besides the catalog. */
  footer: FooterContent;
}

export const localeRoute = getRouteApi('/$locale');

/** The `/$locale` loader data among the matches a `head` function gets. */
export function localeDataOf(
  matches: readonly { routeId: string; loaderData?: unknown }[],
): LocaleData | undefined {
  return matches.find((m) => m.routeId === '/$locale')?.loaderData as
    LocaleData | undefined;
}

export function siteOf(data: LocaleData): SiteContext {
  return {
    siteUrl: data.siteUrl,
    locale: data.locale,
    locales: data.locales,
    defaultLocale: data.defaultLocale,
  };
}

/** Translator for `head` functions, which run outside React. */
export function translatorOf(data: LocaleData) {
  // Catalogs are merged over English, so they have its keys.
  return createTranslator({
    locale: data.locale,
    messages: data.messages as EnglishMessages,
  });
}
