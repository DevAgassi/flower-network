import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  type StoreOption,
  getNetworkClock,
  listProducts,
} from '#/catalog/catalog.functions';
import {
  CATEGORIES_TREE,
  OCCASIONS_TREE,
  heroPhotos,
  taxonCards,
  withTones,
} from '#/catalog/home-content';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { type NetworkClock, nextOpening } from '#/catalog/store-hours';
import { Banner } from '#/sections/banner';
import { Hero } from '#/sections/hero';
import { PhotoCards } from '#/sections/photo-cards';
import { PhotoTiles } from '#/sections/photo-tiles';
import { PRODUCT_ROW_SIZE, ProductRow } from '#/sections/product-row';
import { Questions } from '#/sections/questions';
import { PageSections } from '#/sections/section-parts';
import { type ShopCard, ShopCards } from '#/sections/shop-cards';
import { seoHead } from '#/seo/seo';

const HERO_PHOTOS = 3;
const HERO_CHOICES = 6;
const CATEGORIES = 6;
const OCCASIONS = 3;
const SHOPS = 4;
const QUESTIONS = ['pickup', 'slot', 'card', 'account'] as const;

/** Home of a locale by the design: the sections of `#/sections` with the network's data. */
export const Route = createFileRoute('/$locale/')({
  loader: async ({ params }) => {
    const [page, clock] = await Promise.all([
      listProducts({
        data: { locale: params.locale, limit: PRODUCT_ROW_SIZE + HERO_PHOTOS },
      }),
      getNetworkClock(),
    ]);
    return { products: page.items, clock };
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      path: '',
      title: t('meta.title'),
      description: t('meta.description'),
    });
  },
  component: Home,
});

function Home() {
  const t = useTranslations('home');
  const shopCard = useShopCard();
  const { products, clock } = Route.useLoaderData();
  const { locale, taxonomies, stores } = localeRoute.useLoaderData();
  const catalog = `/${locale}/products`;

  return (
    <PageSections>
      <Hero
        title={t('hero.title')}
        text={t('hero.text')}
        photos={heroPhotos(products, PRODUCT_ROW_SIZE, HERO_PHOTOS)}
        choice={{
          label: t('hero.choice'),
          options: taxonCards(taxonomies, OCCASIONS_TREE, locale, HERO_CHOICES),
        }}
        action={{ label: t('hero.action'), path: catalog }}
      />
      <PhotoTiles
        title={t('categories.title')}
        link={{ label: t('categories.all'), path: catalog }}
        tiles={taxonCards(taxonomies, CATEGORIES_TREE, locale, CATEGORIES)}
      />
      <ProductRow
        title={t('newest.title')}
        link={{ label: t('newest.all'), path: catalog }}
        products={products}
      />
      <PhotoCards
        title={t('occasions')}
        cards={withTones(
          taxonCards(taxonomies, OCCASIONS_TREE, locale, OCCASIONS),
        )}
      />
      <Banner title={t('banner.title')} text={t('banner.text')} />
      <ShopCards
        title={t('shops.title')}
        text={t('shops.text')}
        link={
          stores.length > SHOPS
            ? { label: t('shops.all'), path: `/${locale}/stores` }
            : undefined
        }
        shops={stores
          .slice(0, SHOPS)
          .map((store) => shopCard(store, clock, catalog))}
      />
      <Questions
        title={t('questions.title')}
        questions={QUESTIONS.map((key) => ({
          ask: t(`questions.${key}.ask`),
          answer: t(`questions.${key}.answer`),
        }))}
      />
    </PageSections>
  );
}

/** Turns a store into a card: when it is open next, and the link to its products. */
function useShopCard() {
  const t = useTranslations('home.shops');
  const tStores = useTranslations('stores');
  const tDay = useTranslations('weekday');

  return (
    store: StoreOption,
    clock: NetworkClock,
    catalog: string,
  ): ShopCard => {
    const opening = nextOpening(store.hours, clock);
    return {
      id: store.id,
      name: store.name,
      when:
        opening &&
        (opening.kind === 'weekday'
          ? t('weekday', {
              day: tDay(String(opening.weekday) as '1'),
              time: opening.time,
            })
          : t(opening.kind, { time: opening.time })),
      today: opening?.kind === 'openUntil' || opening?.kind === 'today',
      link: {
        label: tStores('choose'),
        ariaLabel: tStores('chooseLabel', { name: store.name }),
        path: catalog,
        search: { store: store.id },
      },
    };
  };
}
