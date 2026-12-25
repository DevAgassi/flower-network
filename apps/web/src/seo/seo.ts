// Head tags and sitemap of the storefront pages (STF-01). Pure: the routes
// pass the site URL and locales from the `/$locale` loader.

export interface SiteContext {
  /** Public origin without a trailing slash (SITE_URL). */
  siteUrl: string;
  locale: string;
  locales: readonly string[];
  /** Target of `hreflang="x-default"`. */
  defaultLocale: string;
}

export interface PageSeo {
  /**
   * Path after the locale: '' for home, '/p/rose' for a product. Omitted for
   * private pages (cart, checkout, order status): no canonical, hreflang or
   * og:url is emitted for them.
   */
  path?: string;
  title: string;
  description?: string | null;
  image?: string | null;
  /** Filtered, searched or later pages: followed but not indexed. */
  noindex?: boolean;
  /**
   * The languages the page is written in besides the default one; absent for
   * a page that is in all of them. In any other language it repeats the
   * default version, so search engines are sent there.
   */
  locales?: readonly string[];
  type?: 'website' | 'product' | 'article';
  /** Facts of the page for search engines (`structured-data.ts`). */
  structured?: readonly JsonLd[];
}

/** A schema.org object. */
export type JsonLd = { '@context': string; '@type': string } & Record<
  string,
  unknown
>;

type MetaTag = Record<string, unknown>;
type LinkTag = Record<string, string>;

/** Absolute URL of a page in a locale. */
export function pageUrl(siteUrl: string, locale: string, path: string): string {
  return `${siteUrl}/${locale}${path}`;
}

/** The languages a page is written in, in the order of the site. */
function versionsOf(
  site: Pick<SiteContext, 'locales' | 'defaultLocale'>,
  written: readonly string[] | undefined,
): readonly string[] {
  if (!written) return site.locales;
  return site.locales.filter(
    (locale) => locale === site.defaultLocale || written.includes(locale),
  );
}

/** A description of at most `max` characters, cut at a word boundary. */
export function excerpt(
  text: string | null | undefined,
  max = 160,
): string | undefined {
  const flat = text?.replace(/\s+/g, ' ').trim();
  if (!flat) return undefined;
  if (flat.length <= max) return flat;
  // One character is left for the ellipsis; a space right after the kept
  // part still counts as a word boundary.
  const space = flat.slice(0, max).lastIndexOf(' ');
  const cut = space > max / 2 ? flat.slice(0, space) : flat.slice(0, max - 1);
  return `${cut.trimEnd()}…`;
}

/** Title, description, canonical, hreflang alternates, Open Graph tags, JSON-LD. */
export function seoHead(
  site: SiteContext,
  page: PageSeo,
): { meta: MetaTag[]; links: LinkTag[] } {
  const { path } = page;
  const versions = versionsOf(site, page.locales);
  const locale = versions.includes(site.locale)
    ? site.locale
    : site.defaultLocale;
  const url =
    path === undefined ? undefined : pageUrl(site.siteUrl, locale, path);
  const description = excerpt(page.description);
  const meta: MetaTag[] = [
    { title: page.title },
    { property: 'og:title', content: page.title },
    { property: 'og:type', content: page.type ?? 'website' },
    { property: 'og:locale', content: locale.replace('-', '_') },
  ];
  if (url) meta.push({ property: 'og:url', content: url });
  if (description) {
    meta.push(
      { name: 'description', content: description },
      { property: 'og:description', content: description },
    );
  }
  if (page.image) meta.push({ property: 'og:image', content: page.image });
  if (page.noindex) meta.push({ name: 'robots', content: 'noindex,follow' });
  for (const data of page.structured ?? []) {
    // The router writes it as a JSON-LD script and escapes `<`, `>` and `&`.
    meta.push({ 'script:ld+json': data });
  }
  const links: LinkTag[] =
    url === undefined || path === undefined
      ? []
      : [
          { rel: 'canonical', href: url },
          ...versions.map((version) => ({
            rel: 'alternate',
            hrefLang: version,
            href: pageUrl(site.siteUrl, version, path),
          })),
          {
            rel: 'alternate',
            hrefLang: 'x-default',
            href: pageUrl(site.siteUrl, site.defaultLocale, path),
          },
        ];
  return { meta, links };
}

export interface SitemapPage {
  /** Path after the locale, as in `PageSeo`. */
  path: string;
  /** ISO date-time of the last change, when known. */
  lastmod?: string;
  /** As in `PageSeo`. */
  locales?: readonly string[];
}

function xml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * `sitemap.xml`: one `<url>` per page per language it is written in, each
 * listing every language version (and `x-default`) as `xhtml:link` alternates.
 */
export function buildSitemap(
  pages: readonly SitemapPage[],
  site: Omit<SiteContext, 'locale'>,
): string {
  const alternates = (path: string, versions: readonly string[]) =>
    [
      ...versions.map((locale) => [locale, locale] as const),
      ['x-default', site.defaultLocale] as const,
    ]
      .map(
        ([hreflang, locale]) =>
          `<xhtml:link rel="alternate" hreflang="${hreflang}" href="${xml(pageUrl(site.siteUrl, locale, path))}"/>`,
      )
      .join('');
  const urls = pages.flatMap((page) => {
    const versions = versionsOf(site, page.locales);
    return versions.map(
      (locale) =>
        `<url><loc>${xml(pageUrl(site.siteUrl, locale, page.path))}</loc>${
          page.lastmod ? `<lastmod>${xml(page.lastmod)}</lastmod>` : ''
        }${alternates(page.path, versions)}</url>`,
    );
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}
