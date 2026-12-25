import { defaultParseSearch } from '@tanstack/react-router';
import type { PageLink } from '#/sections/section-parts';

/** What a link in a content page may lead to: a page of the site, another site, a mail, a phone. */
const ALLOWED = /^(?:\/(?![/\\])|https?:\/\/|mailto:|tel:)/i;

/** The language of the visitor, and the ones an address may start with. */
export interface LinkSite {
  locale: string;
  locales: readonly string[];
}

/**
 * An address staff wrote, as a link of a section; null when it is not one the
 * page may lead to (`javascript:`). A page of the site is written without the
 * language and opens in the visitor's one, also when it was copied with one.
 */
export function contentLink(
  address: string,
  { locale, locales }: LinkSite,
): PageLink | null {
  if (!ALLOWED.test(address)) return null;
  if (!address.startsWith('/')) return { path: address };
  const [, path = '', query, hash] =
    /^([^?#]*)(\?[^#]*)?(?:#(.*))?$/s.exec(address) ?? [];
  const segments = path.split('/').filter(Boolean);
  if (segments[0] && locales.includes(segments[0])) segments.shift();
  return {
    path: `/${[locale, ...segments].join('/')}`,
    // Read as the router reads an address, so it writes the same one back.
    ...(query && { search: defaultParseSearch(query) as PageLink['search'] }),
    ...(hash && { hash }),
  };
}
