import type {
  Product,
  ProductCard,
  StoreOption,
  VariantStock,
} from '#/catalog/catalog.functions';
import { categorySplat } from '#/catalog/catalog-paths';
import { CATEGORIES_TREE, OCCASIONS_TREE } from '#/catalog/home-content';
import { type Opening, nextOpening } from '#/catalog/store-hours';
import type { LabelledLink } from '#/sections/section-parts';

// Pure helpers of the product page (STF-07). No server or React code here.

type Photo = Product['media'][number];
type ProductTaxon = Product['taxons'][number];
type Store = Pick<StoreOption, 'id' | 'name' | 'hours'>;

/** Photos of the product with those of the chosen variant first. */
export function galleryPhotos(
  media: readonly Photo[],
  variantId: string,
): Photo[] {
  const own = (photo: Photo) => Number(photo.variantId === variantId);
  return [...media].sort((a, b) => own(b) - own(a));
}

/**
 * Changes when the gallery has to start again from its first photo: a choice
 * of a variant with photos of its own. Sizes of one bouquet usually share the
 * photos, and then the visitor stays on the one they look at.
 */
export function galleryKey(media: readonly Photo[], variantId: string): string {
  return media.some((photo) => photo.variantId === variantId)
    ? variantId
    : 'shared';
}

/** Turns the photos round: after the last one comes the first. */
export function wrapIndex(index: number, count: number): number {
  return ((index % count) + count) % count;
}

const SWIPE_PX = 40;

/** What a finger's path means: 1 is the next photo, -1 the previous, 0 none. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/** Link to the page of a category or an occasion the product is in. */
export function taxonLink(
  taxon: Pick<ProductTaxon, 'taxonomySlug' | 'path' | 'name'>,
  locale: string,
): LabelledLink {
  return {
    label: taxon.name,
    path: `/${locale}/${categorySplat(taxon.taxonomySlug, taxon.path)}`,
  };
}

/** The occasions the product belongs to. */
export function occasionLinks(
  taxons: readonly ProductTaxon[],
  locale: string,
): LabelledLink[] {
  return taxons
    .filter((taxon) => taxon.taxonomySlug === OCCASIONS_TREE)
    .map((taxon) => taxonLink(taxon, locale));
}

/** Top categories whose products stand in water, with the wording of the advice. */
const CARE = { bouquets: 'bouquet', flowers: 'flowers' } as const;
export type Care = (typeof CARE)[keyof typeof CARE];

/** Which care advice fits; null for plants in pots, gifts and packaging. */
export function careOf(taxons: readonly ProductTaxon[]): Care | null {
  for (const { taxonomySlug, path } of taxons) {
    if (taxonomySlug !== CATEGORIES_TREE) continue;
    const top = path.split('.')[0];
    if (top === 'bouquets' || top === 'flowers') return CARE[top];
  }
  return null;
}

/** Other products of the same category. */
export function similarProducts(
  products: readonly ProductCard[],
  productId: string,
): ProductCard[] {
  return products.filter((product) => product.id !== productId);
}

/** A shop with the pieces of the chosen variant it can sell. */
export interface ShopStock {
  id: string;
  name: string;
  qty: number;
  /** When it can be visited next; null when no hours are set. */
  opening: Opening | null;
  /** The variant can be picked up there today. */
  today: boolean;
}

/** What to say when the visitor's own store cannot sell the wanted quantity. */
export interface StoreShortage {
  name: string;
  /** Pieces it has, fewer than wanted. */
  left: number;
  /** Other stores that have enough. */
  others: string[];
}

/** Null when the store has enough, or is not known. */
export function storeShortage(
  shops: readonly Pick<ShopStock, 'id' | 'name' | 'qty'>[],
  storeId: string | null | undefined,
  wanted: number,
): StoreShortage | null {
  const own = shops.find((shop) => shop.id === storeId);
  if (!own || own.qty >= wanted) return null;
  return {
    name: own.name,
    left: own.qty,
    others: shops.filter((shop) => shop.qty >= wanted).map((shop) => shop.name),
  };
}

export function shopStock(
  stores: readonly Store[],
  stock: VariantStock,
): ShopStock[] {
  return stores.map((store) => {
    const qty = stock.qty[store.id] ?? 0;
    const opening = nextOpening(store.hours, stock.clock);
    return {
      id: store.id,
      name: store.name,
      qty,
      opening,
      today:
        qty > 0 && (opening?.kind === 'openUntil' || opening?.kind === 'today'),
    };
  });
}
