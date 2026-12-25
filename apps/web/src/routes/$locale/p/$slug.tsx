import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router';
import { useRef } from 'react';
import { useTranslations } from 'use-intl';
import {
  type Product,
  getProduct,
  getVariantsInStock,
  listProducts,
} from '#/catalog/catalog.functions';
import { categorySteps } from '#/catalog/catalog-paths';
import {
  type LocaleData,
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { Breadcrumbs } from '#/components/breadcrumbs';
import { NotFoundPage } from '#/components/not-found-page';
import { ArticlesAbout } from '#/content/article-cards';
import { getArticlesAbout } from '#/content/articles.functions';
import { BuyBar } from '#/product/buy-bar';
import { BuyCard, PICKUP_ID } from '#/product/buy-card';
import {
  careOf,
  galleryKey,
  galleryPhotos,
  occasionLinks,
  similarProducts,
  storeShortage,
  taxonLink,
} from '#/product/product-content';
import { ProductStage } from '#/product/product-stage';
import { useBuy } from '#/product/use-buy';
import { useShoppingStore } from '#/product/use-shopping-store';
import { useShopStock } from '#/product/use-shop-stock';
import { BouquetLife } from '#/sections/bouquet-life';
import { Facts } from '#/sections/facts';
import { PRODUCT_ROW_SIZE, ProductRow } from '#/sections/product-row';
import { PageSections } from '#/sections/section-parts';
import { TextBlock } from '#/sections/text-block';
import { seoHead } from '#/seo/seo';
import { breadcrumbData, productData } from '#/seo/structured-data';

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
    const [page, inStock, articles] = await Promise.all([
      // One more than the row holds: the product itself may be among them.
      category
        ? listProducts({
            data: { locale, taxonId: category.id, limit: PRODUCT_ROW_SIZE + 1 },
          })
        : null,
      // Only for search engines: the page reads the stock after hydration.
      getVariantsInStock({
        data: { variantIds: product.variants.map((v) => v.id) },
      }).catch(() => null),
      getArticlesAbout({ data: { locale, productId: product.id } }),
    ]);
    return {
      product,
      inStock,
      articles,
      similar: similarProducts(page?.items ?? [], product.id),
    };
  },
  head: ({ matches, loaderData }) => {
    const data = localeDataOf(matches);
    if (!data || !loaderData) return {};
    const { product, inStock } = loaderData;
    const t = translatorOf(data);
    const site = siteOf(data);
    return seoHead(site, {
      path: `/p/${product.slug}`,
      title: `${product.name} · ${t('meta.title')}`,
      description: product.description,
      image: product.media[0]?.url,
      type: 'product',
      structured: [
        productData(site, product, data.currency, inStock),
        breadcrumbData(
          site,
          { home: t('nav.home'), page: product.name },
          productTrail(product, data),
        ),
      ],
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
  const { product, similar, articles } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { locale, stores } = localeRoute.useLoaderData();

  const variant =
    product.variants.find((v) => v.id === search.variant) ??
    product.variants[0];
  const stock = useShopStock(stores, variant.id);
  const buy = useBuy(locale, variant.id);
  const shoppingStore = useShoppingStore(locale);
  const cardButton = useRef<HTMLButtonElement>(null);
  const care = careOf(product.taxons);
  const category = product.taxons[0];

  return (
    <article className="-mt-3 md:-mt-[30px]">
      <CategoryTrail />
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
            shortage={storeShortage(stock.shops, shoppingStore, buy.qty)}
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
        <ArticlesAbout articles={articles} />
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

/** The way to the product's category. */
function productTrail(
  { taxons }: Product,
  { taxonomies, locale }: Pick<LocaleData, 'taxonomies' | 'locale'>,
) {
  const placed = taxons[0];
  const taxonomy = placed && taxonomies.find((x) => x.id === placed.taxonomyId);
  return taxonomy ? categorySteps(taxonomy, placed.path, locale) : [];
}

/** The way to the product's category; a phone has the header instead. */
function CategoryTrail() {
  const { product } = Route.useLoaderData();
  return (
    <Breadcrumbs
      steps={productTrail(product, localeRoute.useLoaderData())}
      className="mb-[18px] max-md:hidden"
    />
  );
}
