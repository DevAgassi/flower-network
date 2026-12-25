import { describe, expect, it } from 'vitest';
import type { Product, ProductCard } from '#/catalog/catalog.functions';
import {
  careOf,
  galleryKey,
  galleryPhotos,
  occasionLinks,
  shopStock,
  storeShortage,
  similarProducts,
  swipeStep,
  taxonLink,
  wrapIndex,
} from './product-content';

const photo = (id: string, variantId: string | null = null) => ({
  id,
  variantId,
  url: `${id}.webp`,
  width: 3,
  height: 4,
  alt: null,
});

const taxon = (
  taxonomySlug: string,
  path: string,
): Product['taxons'][number] => ({
  id: path,
  taxonomyId: taxonomySlug,
  taxonomySlug,
  path,
  name: path.toUpperCase(),
});

describe('gallery', () => {
  const media = [photo('a'), photo('b', 'red'), photo('c'), photo('d', 'blue')];

  it('puts the photos of the chosen variant first and keeps the order of the others', () => {
    expect(galleryPhotos(media, 'blue').map((p) => p.id)).toEqual([
      'd',
      'a',
      'b',
      'c',
    ]);
    expect(galleryPhotos(media, 'none').map((p) => p.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('starts again only for a variant with photos of its own', () => {
    expect(galleryKey(media, 'red')).toBe('red');
    expect(galleryKey(media, 'S')).toBe(galleryKey(media, 'M'));
  });
});

describe('turning the photos', () => {
  it('goes round in both directions', () => {
    expect([wrapIndex(3, 3), wrapIndex(-1, 3), wrapIndex(1, 3)]).toEqual([
      0, 2, 1,
    ]);
  });

  it('follows a sideways swipe and ignores a tap and a scroll', () => {
    expect(swipeStep(-80, 10)).toBe(1);
    expect(swipeStep(80, -10)).toBe(-1);
    expect(swipeStep(-20, 0)).toBe(0);
    expect(swipeStep(-80, 90)).toBe(0);
  });
});

describe('categories of a product', () => {
  const taxons = [
    taxon('categories', 'bouquets.mono'),
    taxon('occasions', 'love'),
    taxon('occasions', 'wedding'),
  ];

  it('links only the occasions', () => {
    expect(occasionLinks(taxons, 'uk')).toEqual([
      { label: 'LOVE', path: '/uk/occasions/love' },
      { label: 'WEDDING', path: '/uk/occasions/wedding' },
    ]);
  });

  it('links a nested category by its full path', () => {
    expect(taxonLink(taxons[0]!, 'en').path).toBe(
      '/en/categories/bouquets/mono',
    );
  });

  it('gives care advice to cut flowers and bouquets only', () => {
    expect(careOf(taxons)).toBe('bouquet');
    expect(careOf([taxon('categories', 'flowers')])).toBe('flowers');
    expect(careOf([taxon('categories', 'potted-plants')])).toBeNull();
    expect(careOf([taxon('occasions', 'flowers')])).toBeNull();
    expect(careOf([])).toBeNull();
  });
});

it('leaves the product itself out of the similar ones', () => {
  const card = (id: string) => ({ id }) as ProductCard;
  expect(similarProducts([card('a'), card('b')], 'a')).toEqual([card('b')]);
});

describe('stock of the shops', () => {
  const hours = (weekday: number) => [
    { weekday, opensAt: '09:00', closesAt: '20:00' },
  ];
  const stores = [
    { id: 'open', name: 'Open', hours: hours(1) },
    { id: 'tomorrow', name: 'Tomorrow', hours: hours(2) },
    { id: 'empty', name: 'Empty', hours: hours(1) },
    { id: 'no-hours', name: 'No hours', hours: [] },
  ];
  const stock = {
    clock: { weekday: 1, time: '12:00' },
    qty: { open: 4, tomorrow: 2, 'no-hours': 1, closed: 9 },
  };

  it('lists every shop in its order and drops a shop the page does not know', () => {
    expect(shopStock(stores, stock).map((s) => [s.id, s.qty])).toEqual([
      ['open', 4],
      ['tomorrow', 2],
      ['empty', 0],
      ['no-hours', 1],
    ]);
  });

  it('is for today only with pieces in a shop that still opens today', () => {
    expect(shopStock(stores, stock).map((s) => s.today)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(shopStock(stores, stock)[0]?.opening).toEqual({
      kind: 'openUntil',
      time: '20:00',
    });
  });
});

describe("shortage in the visitor's store", () => {
  const shops = [
    { id: 'a', name: 'A', qty: 0 },
    { id: 'b', name: 'B', qty: 2 },
    { id: 'c', name: 'C', qty: 5 },
  ];

  it('names the stores that have the wanted quantity', () => {
    expect(storeShortage(shops, 'a', 1)).toEqual({
      name: 'A',
      left: 0,
      others: ['B', 'C'],
    });
    expect(storeShortage(shops, 'b', 3)?.others).toEqual(['C']);
    expect(storeShortage(shops, 'b', 9)?.others).toEqual([]);
  });

  it('is silent when there is enough or no store is chosen', () => {
    expect(storeShortage(shops, 'b', 2)).toBeNull();
    expect(storeShortage(shops, null, 1)).toBeNull();
    expect(storeShortage(shops, 'closed', 1)).toBeNull();
  });
});
