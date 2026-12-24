import { describe, expect, it } from 'vitest';
import type { ProductCard, Taxonomy } from './catalog.functions';
import { heroPhotos, taxonCards, withTones } from './home-content';

const taxon = (path: string, parentId: string | null = null) => ({
  id: path,
  parentId,
  slug: path.split('.').at(-1) ?? path,
  path,
  name: path.toUpperCase(),
  description: null,
  photo: null,
  position: 0,
  depth: path.split('.').length,
});

const occasions: Taxonomy = {
  id: 't',
  slug: 'occasions',
  name: 'Occasions',
  taxons: [
    {
      ...taxon('love'),
      description: 'Roses',
      photo: { url: 'love.webp', width: 10, height: 20 },
    },
    taxon('love.roses', 'love'),
    taxon('wedding'),
    taxon('thanks'),
  ],
};

const product = (id: string, withImage = true) =>
  ({
    id,
    image: withImage
      ? { url: `${id}.webp`, width: 4, height: 5, alt: id }
      : null,
  }) as ProductCard;

describe('taxonCards', () => {
  it('takes the top level only, with text, photo and a link in the locale', () => {
    const cards = taxonCards([occasions], 'occasions', 'uk', 2);
    expect(cards).toEqual([
      {
        label: 'LOVE',
        path: '/uk/c/occasions/love',
        text: 'Roses',
        photo: { url: 'love.webp', width: 10, height: 20 },
      },
      {
        label: 'WEDDING',
        path: '/uk/c/occasions/wedding',
        text: null,
        photo: null,
      },
    ]);
  });

  it('is empty when the network has no such tree', () => {
    expect(taxonCards([occasions], 'categories', 'uk', 6)).toEqual([]);
  });
});

describe('withTones', () => {
  it('gives neighbours different tones and starts again', () => {
    const [card] = taxonCards([occasions], 'occasions', 'uk', 1);
    if (!card) throw new Error('no card');
    expect(withTones([card, card, card, card]).map((c) => c.tone)).toEqual([
      'birthday',
      'love',
      'sky',
      'birthday',
    ]);
  });
});

describe('heroPhotos', () => {
  const urls = (products: ProductCard[]) =>
    heroPhotos(products, 2, 3).map((photo) => photo.url);

  it('prefers products outside the row under it', () => {
    expect(urls(['a', 'b', 'c', 'd', 'e'].map((id) => product(id)))).toEqual([
      'c.webp',
      'd.webp',
      'e.webp',
    ]);
  });

  it('falls back to the row and skips products without a photo', () => {
    expect(urls([product('a'), product('b', false), product('c')])).toEqual([
      'c.webp',
      'a.webp',
    ]);
  });

  it('is empty without photos', () => {
    expect(urls([product('a', false)])).toEqual([]);
  });
});
