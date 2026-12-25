import { describe, expect, it } from 'vitest';
import { buildSitemap, excerpt, seoHead } from './seo';

const site = {
  siteUrl: 'https://shop.example.com',
  locale: 'uk',
  locales: ['en', 'uk'],
  defaultLocale: 'uk',
};

describe('seoHead without a path', () => {
  it('keeps noindex but emits no canonical, alternates or og:url', () => {
    const head = seoHead(
      {
        siteUrl: 'https://x.test',
        locale: 'en',
        locales: ['en', 'uk'],
        defaultLocale: 'en',
      },
      { title: 'Cart', noindex: true },
    );
    expect(head.links).toEqual([]);
    expect(head.meta).toContainEqual({
      name: 'robots',
      content: 'noindex,follow',
    });
    expect(head.meta.some((m) => m.property === 'og:url')).toBe(false);
  });
});

describe('seoHead', () => {
  it('gives canonical, hreflang alternates and Open Graph tags', () => {
    const head = seoHead(site, {
      path: '/p/rose',
      title: 'Rose',
      description: 'Red\n  rose',
      image: 'https://cdn.example.com/rose.webp',
      type: 'product',
    });
    expect(head.links).toEqual([
      { rel: 'canonical', href: 'https://shop.example.com/uk/p/rose' },
      {
        rel: 'alternate',
        hrefLang: 'en',
        href: 'https://shop.example.com/en/p/rose',
      },
      {
        rel: 'alternate',
        hrefLang: 'uk',
        href: 'https://shop.example.com/uk/p/rose',
      },
      {
        rel: 'alternate',
        hrefLang: 'x-default',
        href: 'https://shop.example.com/uk/p/rose',
      },
    ]);
    expect(head.meta).toEqual(
      expect.arrayContaining([
        { title: 'Rose' },
        { name: 'description', content: 'Red rose' },
        { property: 'og:type', content: 'product' },
        { property: 'og:image', content: 'https://cdn.example.com/rose.webp' },
        { property: 'og:url', content: 'https://shop.example.com/uk/p/rose' },
      ]),
    );
    expect(head.meta).not.toContainEqual(
      expect.objectContaining({ name: 'robots' }),
    );
  });

  it('marks filtered pages noindex and leaves out an empty description', () => {
    const head = seoHead(site, {
      path: '/products',
      title: 'All',
      description: ' ',
      noindex: true,
    });
    expect(head.meta).toContainEqual({
      name: 'robots',
      content: 'noindex,follow',
    });
    expect(head.meta).not.toContainEqual(
      expect.objectContaining({ name: 'description' }),
    );
  });
});

describe('a page that is not written in every language', () => {
  const three = { ...site, locales: ['en', 'pl', 'uk'] };
  const linksOf = (locale: string) =>
    seoHead(
      { ...three, locale },
      { path: '/delivery', title: 'Delivery', locales: ['pl'] },
    ).links.map((link) => [link.hrefLang ?? link.rel, link.href]);
  const url = (locale: string) => `https://shop.example.com/${locale}/delivery`;
  const alternates = [
    ['pl', url('pl')],
    ['uk', url('uk')],
    ['x-default', url('uk')],
  ];

  it('is canonical in its own languages, elsewhere in the default one', () => {
    expect(linksOf('pl')).toEqual([['canonical', url('pl')], ...alternates]);
    expect(linksOf('en')).toEqual([['canonical', url('uk')], ...alternates]);
  });

  it('is in the sitemap only in its own languages', () => {
    const xml = buildSitemap([{ path: '/delivery', locales: ['pl'] }], three);
    expect(
      [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, loc]) => loc),
    ).toEqual([url('pl'), url('uk')]);
    expect(xml).not.toContain('hreflang="en"');
  });
});

describe('excerpt', () => {
  it('cuts long text at a word boundary', () => {
    const text = 'word '.repeat(50);
    const cut = excerpt(text, 20);
    expect(cut).toBe('word word word word…');
    expect(excerpt('short')).toBe('short');
    expect(excerpt(null)).toBeUndefined();
  });
});

describe('buildSitemap', () => {
  it('lists every page in every locale with alternates and escapes URLs', () => {
    const xml = buildSitemap(
      [{ path: '' }, { path: '/p/a&b', lastmod: '2026-11-30T10:00:00.000Z' }],
      { siteUrl: site.siteUrl, locales: site.locales, defaultLocale: 'uk' },
    );
    expect(xml.match(/<url>/g)).toHaveLength(4);
    expect(xml).toContain('<loc>https://shop.example.com/en</loc>');
    expect(xml).toContain(
      '<loc>https://shop.example.com/uk/p/a&amp;b</loc><lastmod>2026-11-30T10:00:00.000Z</lastmod>',
    );
    expect(xml).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://shop.example.com/uk/p/a&amp;b"/>',
    );
    expect(xml.startsWith('<?xml')).toBe(true);
  });
});
