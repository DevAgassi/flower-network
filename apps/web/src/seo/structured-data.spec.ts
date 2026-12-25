import { describe, expect, it } from 'vitest';
import type { Product, StoreOption } from '#/catalog/catalog.functions';
import { seoHead } from './seo';
import {
  articleData,
  breadcrumbData,
  productData,
  storesData,
} from './structured-data';

const site = {
  siteUrl: 'https://shop.example.com',
  locale: 'uk',
  locales: ['en', 'uk'],
  defaultLocale: 'uk',
};

type Variant = Product['variants'][number];
type Photo = Product['media'][number];

const variant = (id: string, values: string[], price = '10050'): Variant => ({
  id,
  sku: `SKU-${id}`,
  kitType: 'none',
  optionValueIds: values,
  price,
  priceText: '',
  components: [],
});

const photo = (id: string, variantId: string | null): Photo => ({
  id,
  url: `https://cdn.example.com/${id}.webp`,
  width: 1,
  height: 1,
  alt: null,
  variantId,
});

const optionType = (slug: string, name: string, values: string[]) => ({
  id: slug,
  slug,
  name,
  values: values.map((id) => ({ id, slug: id, name: id.toUpperCase() })),
});

const product = (fields: Partial<Product>): Product => ({
  id: 'p1',
  slug: 'rose',
  name: 'Rose',
  description: null,
  media: [],
  optionTypes: [],
  variants: [variant('v1', [])],
  taxons: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...fields,
});

describe('articleData', () => {
  const article = {
    slug: 'roses',
    title: 'Roses',
    summary: 'Short',
    image: 'https://cdn.example.com/c.webp',
    locale: 'en',
    publishedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };

  it('has a type and an address of its own for news', () => {
    expect(articleData(site, article, 'Flowers', 'news')).toMatchObject({
      '@type': 'NewsArticle',
      url: 'https://shop.example.com/en/news/roses',
    });
  });

  it('names the article, its dates and the network as the author', () => {
    const network = {
      '@type': 'Organization',
      name: 'Flowers',
      url: 'https://shop.example.com/en',
    };
    expect(articleData({ ...site, locale: 'en' }, article, 'Flowers')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'Roses',
      description: 'Short',
      image: ['https://cdn.example.com/c.webp'],
      url: 'https://shop.example.com/en/blog/roses',
      inLanguage: 'en',
      datePublished: article.publishedAt,
      dateModified: article.updatedAt,
      author: network,
      publisher: network,
    });
  });

  it('points to the default version where the article repeats it', () => {
    expect(
      articleData(
        { ...site, locale: 'en' },
        { ...article, locale: null },
        'Flowers',
      ),
    ).toMatchObject({
      url: 'https://shop.example.com/uk/blog/roses',
      inLanguage: 'uk',
    });
  });
});

describe('productData', () => {
  it('describes a product with one variant as an offer of its page', () => {
    const data = productData(
      site,
      product({ description: ' Red rose ', media: [photo('a', null)] }),
      'UAH',
      ['v1'],
    );
    expect(data).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Rose',
      description: 'Red rose',
      url: 'https://shop.example.com/uk/p/rose',
      sku: 'SKU-v1',
      image: ['https://cdn.example.com/a.webp'],
      offers: {
        '@type': 'Offer',
        url: 'https://shop.example.com/uk/p/rose',
        priceCurrency: 'UAH',
        price: '100.50',
        availability: 'https://schema.org/InStock',
      },
    });
  });

  it('gives every variant its page, options, price and availability', () => {
    const data = productData(
      site,
      product({
        optionTypes: [
          optionType('stem-length', 'Length', ['60cm']),
          optionType('colour', 'Colour', ['red', 'white']),
        ],
        variants: [
          variant('v1', ['60cm', 'red']),
          variant('v2', ['60cm', 'white'], '7'),
        ],
      }),
      'UAH',
      ['v2'],
    );
    expect(data).toMatchObject({
      '@type': 'ProductGroup',
      productGroupID: 'p1',
      url: 'https://shop.example.com/uk/p/rose',
      variesBy: ['https://schema.org/color'],
      hasVariant: [
        {
          name: 'Rose, 60CM, RED',
          sku: 'SKU-v1',
          color: 'RED',
          additionalProperty: [
            { '@type': 'PropertyValue', name: 'Length', value: '60CM' },
          ],
          offers: {
            url: 'https://shop.example.com/uk/p/rose?variant=v1',
            price: '100.50',
            availability: 'https://schema.org/OutOfStock',
          },
        },
        {
          color: 'WHITE',
          offers: {
            url: 'https://shop.example.com/uk/p/rose?variant=v2',
            price: '0.07',
            availability: 'https://schema.org/InStock',
          },
        },
      ],
    });
  });

  it('does not show the photo of another variant', () => {
    const variants = [variant('v1', []), variant('v2', []), variant('v3', [])];
    const images = (media: Photo[]) =>
      (
        productData(site, product({ media, variants }), 'UAH', null)
          .hasVariant as { image?: string[] }[]
      ).map(({ image }) => image);
    expect(images([photo('a', 'v1'), photo('b', null)])).toEqual([
      ['https://cdn.example.com/a.webp'],
      ['https://cdn.example.com/b.webp'],
      ['https://cdn.example.com/b.webp'],
    ]);
    expect(images([photo('a', 'v1')])).toEqual([
      ['https://cdn.example.com/a.webp'],
      undefined,
      undefined,
    ]);
  });

  it('says nothing about a stock it does not know, nor a fraction the currency lacks', () => {
    const data = productData(site, product({}), 'JPY', null);
    expect(data.offers).toEqual({
      '@type': 'Offer',
      url: 'https://shop.example.com/uk/p/rose',
      priceCurrency: 'JPY',
      price: '10050',
    });
  });
});

describe('breadcrumbData', () => {
  it('starts at the home page and ends with the page itself', () => {
    const data = breadcrumbData(site, { home: 'Home', page: 'Rose' }, [
      {
        name: 'Flowers',
        link: { path: '/uk/categories/flowers', search: { store: 's1' } },
      },
    ]);
    expect(data.itemListElement).toEqual([
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: 'https://shop.example.com/uk',
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Flowers',
        item: 'https://shop.example.com/uk/categories/flowers',
      },
      { '@type': 'ListItem', position: 3, name: 'Rose' },
    ]);
  });
});

describe('storesData', () => {
  const store: StoreOption = {
    id: 's1',
    name: 'Flowers Podil',
    address: 'Main st. 1, Kyiv',
    latitude: 50.4,
    longitude: 30.5,
    phone: '+380 44 000 00 00',
    hours: [
      { weekday: 1, opensAt: '08:00', closesAt: '21:00' },
      { weekday: 7, opensAt: '09:00', closesAt: '24:00' },
    ],
  };

  it('describes a shop with its address, place and hours', () => {
    expect(storesData(site, [store], 'UA')).toEqual([
      {
        '@context': 'https://schema.org',
        '@type': 'Florist',
        '@id': 'https://shop.example.com/uk/stores#s1',
        name: 'Flowers Podil',
        url: 'https://shop.example.com/uk/stores',
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Main st. 1, Kyiv',
          addressCountry: 'UA',
        },
        geo: { '@type': 'GeoCoordinates', latitude: 50.4, longitude: 30.5 },
        telephone: '+380 44 000 00 00',
        openingHoursSpecification: [
          {
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: 'https://schema.org/Monday',
            opens: '08:00',
            closes: '21:00',
          },
          {
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: 'https://schema.org/Sunday',
            opens: '09:00',
            closes: '23:59',
          },
        ],
      },
    ]);
  });

  it('leaves out a phone and hours that are not set', () => {
    const [data] = storesData(
      site,
      [{ ...store, phone: null, hours: [] }],
      'UA',
    );
    expect(data).not.toHaveProperty('telephone');
    expect(data).not.toHaveProperty('openingHoursSpecification');
  });
});

describe('seoHead with structured data', () => {
  it('passes it on as JSON-LD', () => {
    const data = breadcrumbData(site, { home: 'Home', page: 'Rose' }, []);
    expect(
      seoHead(site, { path: '', title: 'Rose', structured: [data] }).meta,
    ).toContainEqual({ 'script:ld+json': data });
  });
});
