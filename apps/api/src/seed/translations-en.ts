/**
 * English content of the seeded catalog and network (PLT-16). The base
 * content is Ukrainian; `demo` and `volume` add these as `en` translations
 * when `en` is one of LOCALES. Slugs are English already, so most names are
 * the slug made readable; the rest are listed here.
 */

/** `other-flowers` -> `Other flowers`. */
export function humanize(slug: string): string {
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Taxon paths whose English name is not the readable slug. */
const TAXON_NAMES: Record<string, string> = {
  'bouquets.mono': 'Single-flower bouquets',
  'bouquets.mixed': 'Mixed bouquets',
  'bouquets.wedding': 'Wedding bouquets',
  'occasion.thanks': 'Thank you',
};

/** English name of a taxon by its path (`flowers.roses`, `occasion.love`). */
export function taxonNameEn(path: string): string {
  return TAXON_NAMES[path] ?? humanize(path.split('.').at(-1) as string);
}

/** `OCCASION_TEXTS` in English, by slug. */
export const OCCASION_TEXTS_EN: Record<string, string> = {
  birthday: 'Bright bouquets, arrangements and small gifts',
  love: 'Roses and soft bouquets for someone close',
  wedding: 'Bridal bouquets and flowers for the guests',
  thanks: 'Quiet bouquets to say thank you',
  apology: 'Soft flowers when words are hard to find',
};

/** English name of an option value; null when it reads the same (sizes S/M/L). */
export function optionValueNameEn(
  typeSlug: string,
  valueSlug: string,
): string | null {
  if (typeSlug === 'stem-length') return `${valueSlug} cm`;
  if (typeSlug === 'size') return null;
  return humanize(valueSlug);
}

/** Store districts in English, in the order of the Ukrainian list. */
export const DISTRICTS_EN = [
  'Podil',
  'Pechersk',
  'Obolon',
  'Pozniaky',
  'Troieshchyna',
  'Livoberezhna',
  'Lybidska',
  'Akademmistechko',
  'Teremky',
  'Demiivka',
  'Sviatoshyn',
  'Borshchahivka',
  'Osokorky',
  'Kharkivska',
  'Lukianivka',
  'Shuliavka',
  'Nyvky',
  'Vynohradar',
  'Vydubychi',
  'Rusanivka',
];

/** Warehouse names in English, in the order of the Ukrainian list. */
export const WAREHOUSE_NAMES_EN = [
  'Central Warehouse',
  'Left Bank Warehouse',
  'South Warehouse',
];
