import { currencyFractionDigits, minorToDecimal } from '@flower/i18n';
import type { Product, StoreOption } from '#/catalog/catalog.functions';
import type { CategoryStep } from '#/catalog/catalog-paths';
import type { Article } from '#/content/articles.functions';
import { type JsonLd, type SiteContext, pageUrl } from './seo';

// Facts of the pages for search engines, by schema.org (STF-12). Pure: the
// routes pass them to `seoHead`. Only what the page shows goes in here.

const CONTEXT = 'https://schema.org';

type Variant = Product['variants'][number];

/**
 * The option types search engines know as a property of a product, by slug.
 * Any other one is described as an `additionalProperty`.
 */
const KNOWN_OPTIONS: Record<string, 'color' | 'size'> = {
  color: 'color',
  colour: 'color',
  size: 'size',
};

/** The way to a page: the steps as the visitor sees them, then the page itself. */
export function breadcrumbData(
  site: SiteContext,
  names: { home: string; page?: string },
  steps: readonly Pick<CategoryStep, 'name' | 'link'>[],
): JsonLd {
  const trail = [
    { name: names.home, item: pageUrl(site.siteUrl, site.locale, '') },
    // `search` stays out: the address of a step is its canonical one.
    ...steps.map(({ name, link }) => ({
      name,
      ...(link && { item: `${site.siteUrl}${link.path}` }),
    })),
    ...(names.page ? [{ name: names.page }] : []),
  ];
  return {
    '@context': CONTEXT,
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((step, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      ...step,
    })),
  };
}

const ARTICLE_TYPES = { blog: 'BlogPosting', news: 'NewsArticle' } as const;

/** An article (CNT-04) or news (CNT-06), written in the language it is shown in; the network is its author. */
export function articleData(
  site: SiteContext,
  article: Pick<
    Article,
    | 'slug'
    | 'title'
    | 'summary'
    | 'image'
    | 'locale'
    | 'publishedAt'
    | 'updatedAt'
  >,
  brand: string,
  section: keyof typeof ARTICLE_TYPES = 'blog',
): JsonLd {
  const language = article.locale ?? site.defaultLocale;
  const network = {
    '@type': 'Organization',
    name: brand,
    url: pageUrl(site.siteUrl, language, ''),
  };
  return {
    '@context': CONTEXT,
    '@type': ARTICLE_TYPES[section],
    headline: article.title,
    ...(article.summary && { description: article.summary }),
    ...(article.image && { image: [article.image] }),
    url: pageUrl(site.siteUrl, language, `/${section}/${article.slug}`),
    inLanguage: language,
    datePublished: article.publishedAt,
    dateModified: article.updatedAt,
    author: network,
    publisher: network,
  };
}

/**
 * A product with what each variant costs. `inStock` holds the variants some
 * shop can sell; null when that is not known, and then nothing is said.
 */
export function productData(
  site: SiteContext,
  product: Product,
  currency: string,
  inStock: readonly string[] | null,
): JsonLd {
  const url = pageUrl(site.siteUrl, site.locale, `/p/${product.slug}`);
  const description = product.description?.trim();
  const common = {
    name: product.name,
    ...(description && { description }),
    url,
  };
  const offer = (variant: Variant, variantUrl: string) => ({
    '@type': 'Offer',
    url: variantUrl,
    priceCurrency: currency,
    price: minorToDecimal(
      BigInt(variant.price),
      currencyFractionDigits(currency),
    ),
    ...(inStock && {
      availability: `${CONTEXT}/${inStock.includes(variant.id) ? 'InStock' : 'OutOfStock'}`,
    }),
  });

  if (product.variants.length === 1) {
    const [variant] = product.variants;
    return {
      '@context': CONTEXT,
      '@type': 'Product',
      ...common,
      sku: variant.sku,
      ...photos(product, variant),
      ...optionsOf(product, variant).properties,
      offers: offer(variant, url),
    };
  }

  const variesBy = product.optionTypes.flatMap(({ slug }) =>
    KNOWN_OPTIONS[slug] ? [`${CONTEXT}/${KNOWN_OPTIONS[slug]}`] : [],
  );
  return {
    '@context': CONTEXT,
    '@type': 'ProductGroup',
    ...common,
    productGroupID: product.id,
    ...(variesBy.length > 0 && { variesBy }),
    hasVariant: product.variants.map((variant) => {
      const { names, properties } = optionsOf(product, variant);
      return {
        '@type': 'Product',
        name: [product.name, ...names].join(', '),
        sku: variant.sku,
        ...photos(product, variant),
        ...properties,
        offers: offer(variant, `${url}?variant=${variant.id}`),
      };
    }),
  };
}

/** The photos of the variant, else of the whole product; never of another variant. */
function photos(product: Product, variant: Variant): { image?: string[] } {
  const own = product.media.filter((photo) => photo.variantId === variant.id);
  const shown = own.length
    ? own
    : product.media.filter((photo) => photo.variantId === null);
  return shown.length ? { image: shown.map((photo) => photo.url) } : {};
}

function optionsOf(product: Product, variant: Variant) {
  const options = product.optionTypes.flatMap((type) => {
    const value = type.values.find((v) =>
      variant.optionValueIds.includes(v.id),
    );
    return value ? [{ type, value: value.name }] : [];
  });
  const known = options.filter(({ type }) => KNOWN_OPTIONS[type.slug]);
  const other = options.filter(({ type }) => !KNOWN_OPTIONS[type.slug]);
  return {
    names: options.map(({ value }) => value),
    properties: {
      ...Object.fromEntries(
        known.map(({ type, value }) => [KNOWN_OPTIONS[type.slug], value]),
      ),
      ...(other.length > 0 && {
        additionalProperty: other.map(({ type, value }) => ({
          '@type': 'PropertyValue',
          name: type.name,
          value,
        })),
      }),
    },
  };
}

/** ISO weekday to the name schema.org has for it. */
const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** The shops of the network; `country` is ISO 3166-1 alpha-2. */
export function storesData(
  site: SiteContext,
  stores: readonly StoreOption[],
  country: string,
): JsonLd[] {
  const url = pageUrl(site.siteUrl, site.locale, '/stores');
  return stores.map((store) => ({
    '@context': CONTEXT,
    '@type': 'Florist',
    '@id': `${url}#${store.id}`,
    name: store.name,
    url,
    address: {
      '@type': 'PostalAddress',
      streetAddress: store.address,
      addressCountry: country,
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: store.latitude,
      longitude: store.longitude,
    },
    ...(store.phone && { telephone: store.phone }),
    ...(store.hours.length > 0 && {
      openingHoursSpecification: store.hours.map((day) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: `${CONTEXT}/${WEEKDAYS[day.weekday - 1]}`,
        opens: day.opensAt,
        // Midnight at the end of a day has no other form there.
        closes: day.closesAt === '24:00' ? '23:59' : day.closesAt,
      })),
    }),
  }));
}
