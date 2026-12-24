import {
  Link,
  createFileRoute,
  notFound,
  useNavigate,
} from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore, useState } from 'react';
import { useTranslations } from 'use-intl';
import { getProduct, getVariantStock } from '#/catalog/catalog.functions';
import {
  categorySplat,
  pickVariant,
  taxonTrail,
} from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { AddToCart } from '#/components/add-to-cart';
import { NotFoundPage } from '#/components/not-found-page';
import { seoHead } from '#/seo/seo';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `?variant=<id>`: the chosen variant lives in the URL, so it can be shared. */
function parseProductSearch(raw: Record<string, unknown>): {
  variant?: string;
} {
  return typeof raw.variant === 'string' && UUID.test(raw.variant)
    ? { variant: raw.variant }
    : {};
}

/** A product page: `/{locale}/p/{slug}`; 404 when the storefront hides it. */
export const Route = createFileRoute('/$locale/p/$slug')({
  validateSearch: parseProductSearch,
  loader: async ({ params }) => {
    const product = await getProduct({
      data: { locale: params.locale, slug: params.slug },
    });
    if (!product) throw notFound();
    return product;
  },
  head: ({ matches, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      path: `/p/${loaderData.slug}`,
      title: `${loaderData.name} · ${t('meta.title')}`,
      description: loaderData.description,
      image: loaderData.media[0]?.url,
      type: 'product',
    });
  },
  component: ProductView,
  notFoundComponent: NotFoundPage,
});

const subscribeNothing = () => () => {};

/**
 * Stores with the variant in stock. Read on the client after hydration, so
 * the product HTML stays cacheable and the stock is fresh.
 */
function StoreAvailability({
  locale,
  variantId,
}: {
  locale: string;
  variantId: string;
}) {
  const t = useTranslations('product');
  const mounted = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  const { data, isError } = useQuery({
    queryKey: ['variant-stock', locale, variantId],
    queryFn: () => getVariantStock({ data: { locale, variantId } }),
    enabled: mounted,
    staleTime: 30_000,
  });
  return (
    <section className="mt-6" aria-label={t('availability.title')}>
      <h2 className="font-medium">{t('availability.title')}</h2>
      {isError ? (
        <p className="text-sm text-neutral-600">{t('availability.failed')}</p>
      ) : !data ? (
        <p className="text-sm text-neutral-600">{t('availability.loading')}</p>
      ) : data.length === 0 ? (
        <p className="text-sm text-neutral-600">{t('availability.none')}</p>
      ) : (
        <ul className="text-sm">
          {data.map(({ store, availableQty }) => (
            <li key={store.id}>
              {store.name}: {t('availability.left', { count: availableQty })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ProductView() {
  const t = useTranslations('product');
  const product = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { locale, taxonomies } = localeRoute.useLoaderData();

  const variant =
    product.variants.find((v) => v.id === search.variant) ??
    product.variants[0];
  const photos = [...product.media].sort(
    (a, b) =>
      Number(b.variantId === variant.id) - Number(a.variantId === variant.id),
  );
  const [shown, setShown] = useState<string | null>(null);
  const main = photos.find((p) => p.id === shown) ?? photos[0];

  const placed = product.taxons[0];
  const taxonomy = placed && taxonomies.find((x) => x.id === placed.taxonomyId);
  const trail = taxonomy ? taxonTrail(taxonomy, placed.path) : [];

  return (
    <article>
      {taxonomy && (
        <nav
          aria-label={taxonomy.name}
          className="mb-4 text-sm text-neutral-600"
        >
          <ol className="flex flex-wrap gap-1">
            {trail.map((step, i) => (
              <li key={step.id}>
                {i > 0 && '/ '}
                <Link
                  to="/$locale/c/$"
                  params={{
                    locale,
                    _splat: categorySplat(taxonomy.slug, step.path),
                  }}
                  className="hover:underline"
                >
                  {step.name}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="grid gap-8 md:grid-cols-2">
        <div>
          <div className="aspect-square overflow-hidden rounded-card bg-sky">
            {main ? (
              <img
                src={main.url}
                width={main.width}
                height={main.height}
                alt={main.alt ?? product.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-neutral-500">
                {t('noPhoto')}
              </div>
            )}
          </div>
          {photos.length > 1 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {photos.map((photo) => (
                <li key={photo.id}>
                  <button
                    type="button"
                    onClick={() => setShown(photo.id)}
                    aria-pressed={photo.id === main?.id}
                    className="block h-16 w-16 overflow-hidden rounded border aria-pressed:ring-2"
                  >
                    <img
                      src={photo.url}
                      width={photo.width}
                      height={photo.height}
                      alt={photo.alt ?? product.name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h1 className="section-title">{product.name}</h1>
          <p className="mt-2 text-2xl">{variant.priceText}</p>
          {product.optionTypes.map((type) => (
            <fieldset key={type.id} className="mt-4">
              <legend className="font-medium">{type.name}</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {type.values.map((value) => {
                  const selected = variant.optionValueIds.includes(value.id);
                  return (
                    <button
                      key={value.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        const next = pickVariant(
                          product.variants,
                          variant,
                          value.id,
                        );
                        if (!next) return;
                        setShown(null);
                        void navigate({
                          search: { variant: next.id },
                          replace: true,
                          resetScroll: false,
                        });
                      }}
                      className="min-h-11 rounded border bg-white px-4 aria-pressed:border-blue aria-pressed:bg-sky aria-pressed:ring-1 aria-pressed:ring-blue"
                    >
                      {value.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          {variant.kitType === 'made_to_order' && (
            <p className="mt-4 text-sm text-neutral-600">{t('madeToOrder')}</p>
          )}
          <AddToCart locale={locale} variantId={variant?.id} />
          <StoreAvailability locale={locale} variantId={variant.id} />
          <p className="mt-2 text-xs text-neutral-500">
            {t('sku', { sku: variant.sku })}
          </p>
          {product.description && (
            <p className="mt-6 whitespace-pre-line">{product.description}</p>
          )}
        </div>
      </div>
    </article>
  );
}
