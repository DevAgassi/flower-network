import {
  Link,
  createFileRoute,
  notFound,
  useNavigate,
} from '@tanstack/react-router';
import { useRef } from 'react';
import { useTranslations } from 'use-intl';
import { getProduct, listProducts } from '#/catalog/catalog.functions';
import { categorySplat, taxonTrail } from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { NotFoundPage } from '#/components/not-found-page';
import { BuyBar } from '#/product/buy-bar';
import { BuyCard, PICKUP_ID } from '#/product/buy-card';
import {
  careOf,
  galleryKey,
  galleryPhotos,
  occasionLinks,
  similarProducts,
  taxonLink,
} from '#/product/product-content';
import { ProductStage } from '#/product/product-stage';
import { useBuy } from '#/product/use-buy';
import { useShopStock } from '#/product/use-shop-stock';
import { BouquetLife } from '#/sections/bouquet-life';
import { Facts } from '#/sections/facts';
import { PRODUCT_ROW_SIZE, ProductRow } from '#/sections/product-row';
import { PageSections } from '#/sections/section-parts';
import { TextBlock } from '#/sections/text-block';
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
  loader: async ({ params: { locale, slug } }) => {
    const product = await getProduct({ data: { locale, slug } });
    if (!product) throw notFound();
    const category = product.taxons[0];
    // One more than the row holds: the product itself may be among them.
    const page = category
      ? await listProducts({
          data: { locale, taxonId: category.id, limit: PRODUCT_ROW_SIZE + 1 },
        })
      : null;
    return { product, similar: similarProducts(page?.items ?? [], product.id) };
  },
  head: ({ matches, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const { product } = loaderData;
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      path: `/p/${product.slug}`,
      title: `${product.name} · ${t('meta.title')}`,
      description: product.description,
      image: product.media[0]?.url,
      type: 'product',
    });
  },
  component: ProductPage,
  notFoundComponent: NotFoundPage,
});

function ProductPage() {
  const { product } = Route.useLoaderData();
  // Another product is another page: its own quantity, photo and result.
  return <ProductView key={product.id} />;
}

const LIFE_STEPS = ['fresh', 'bloom', 'dry'] as const;

function ProductView() {
  const t = useTranslations('product');
  const { product, similar } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { locale, stores } = localeRoute.useLoaderData();

  const variant =
    product.variants.find((v) => v.id === search.variant) ??
    product.variants[0];
  const stock = useShopStock(stores, variant.id);
  const buy = useBuy(locale, variant.id);
  const cardButton = useRef<HTMLButtonElement>(null);
  const care = careOf(product.taxons);
  const category = product.taxons[0];

  return (
    <article className="-mt-3 md:-mt-[30px]">
      <Breadcrumbs />
      <PageSections>
        <ProductStage
          photos={galleryPhotos(product.media, variant.id)}
          galleryKey={galleryKey(product.media, variant.id)}
          name={product.name}
          occasions={{
            title: t('occasions'),
            links: occasionLinks(product.taxons, locale),
          }}
        >
          <BuyCard
            product={product}
            variant={variant}
            onChoose={(id) =>
              void navigate({
                search: { variant: id },
                replace: true,
                resetScroll: false,
              })
            }
            inShops={stock.inShops}
            buy={buy}
            locale={locale}
            buttonRef={cardButton}
          />
        </ProductStage>
        <TextBlock title={t('about')} text={product.description ?? ''} />
        <Facts
          tables={[
            {
              title: t('composition.title'),
              rows: variant.components.map((part, index) => ({
                id: String(index),
                name: part.name,
                note: part.options.join(', '),
                value: t('composition.qty', { count: part.qty }),
              })),
            },
            { id: PICKUP_ID, title: t('pickup.title'), rows: stock.rows },
          ]}
        />
        {care && (
          <BouquetLife
            title={t(`life.${care}`)}
            steps={LIFE_STEPS.map((step) => ({
              drawing: step,
              title: t(`life.${step}.title`),
              text: t(`life.${step}.text`),
            }))}
          />
        )}
        <ProductRow
          title={t('similar.title')}
          link={
            category && {
              ...taxonLink(category, locale),
              label: t('similar.all'),
            }
          }
          products={similar}
        />
      </PageSections>
      <BuyBar
        buy={buy}
        priceText={variant.priceText}
        soldOut={stock.inShops === 0}
        locale={locale}
        cardButton={cardButton}
      />
    </article>
  );
}

/** The way from the home page to the product's category; a phone has the header instead. */
function Breadcrumbs() {
  const t = useTranslations('product');
  const tNav = useTranslations('nav');
  const { product } = Route.useLoaderData();
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const placed = product.taxons[0];
  const taxonomy = placed && taxonomies.find((x) => x.id === placed.taxonomyId);
  const trail = taxonomy ? taxonTrail(taxonomy, placed.path) : [];
  return (
    <nav
      aria-label={t('breadcrumbs')}
      className="mb-[18px] text-sm text-stone max-md:hidden"
    >
      <ol className="flex flex-wrap gap-x-2">
        <li>
          <Link to="/$locale" params={{ locale }}>
            {tNav('home')}
          </Link>
        </li>
        {taxonomy &&
          trail.map((step) => (
            <li key={step.id} className="flex gap-x-2">
              <span aria-hidden="true">/</span>
              <Link
                to="/$locale/$"
                params={{
                  locale,
                  _splat: categorySplat(taxonomy.slug, step.path),
                }}
              >
                {step.name}
              </Link>
            </li>
          ))}
      </ol>
    </nav>
  );
}
