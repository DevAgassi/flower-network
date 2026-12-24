import type { PhotoCard } from '#/sections/photo-cards';
import type {
  LabelledLink,
  SectionPhoto,
  Tone,
} from '#/sections/section-parts';
import type { ProductCard, Taxonomy } from './catalog.functions';
import { type Taxon, categorySplat, childTaxons } from './catalog-paths';

// Pure helpers of the home page (STF-06): catalog data turned into the props
// of the sections. No server or React code here.

/** Slugs of the trees the home page shows. A network without one has no such section. */
export const CATEGORIES_TREE = 'categories';
export const OCCASIONS_TREE = 'occasions';

export interface TaxonCard extends LabelledLink {
  text: string | null;
  photo: Taxon['photo'];
}

/** The first top-level categories of a tree, with links in the page locale. */
export function taxonCards(
  taxonomies: readonly Taxonomy[],
  slug: string,
  locale: string,
  limit: number,
): TaxonCard[] {
  const taxonomy = taxonomies.find((t) => t.slug === slug);
  if (!taxonomy) return [];
  return childTaxons(taxonomy, null)
    .slice(0, limit)
    .map((taxon) => ({
      label: taxon.name,
      path: `/${locale}/c/${categorySplat(slug, taxon.path)}`,
      text: taxon.description,
      photo: taxon.photo,
    }));
}

const TONES: readonly Tone[] = ['birthday', 'love', 'sky'];

/** Gives neighbouring cards different tones: a category has no colour of its own. */
export function withTones(cards: readonly TaxonCard[]): PhotoCard[] {
  return cards.map((card, index) => ({
    ...card,
    tone: TONES[index % TONES.length] ?? 'sky',
  }));
}

/**
 * Photos of the first screen: real products, first those that are not in the
 * row of new products right under it.
 */
export function heroPhotos(
  products: readonly ProductCard[],
  inRow: number,
  limit: number,
): SectionPhoto[] {
  return [...products.slice(inRow), ...products.slice(0, inRow)]
    .flatMap(({ image }) => (image ? [image] : []))
    .slice(0, limit);
}
