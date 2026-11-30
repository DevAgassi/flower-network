import {
  FLOWER_SPECIES,
  GIFT_SPECIES,
  GREENERY_SPECIES,
  OCCASIONS,
  PACKAGING_SPECIES,
  PLANT_SPECIES,
  type OptionKey,
  type Species,
} from './catalog-species.js';
import type { StockGroup } from './network-data.js';
import type { ProfileName } from './profiles.js';
import type { Random } from './random.js';
import { humanize } from './translations-en.js';

export type BouquetSize = 's' | 'm' | 'l';

export interface VariantDraft {
  sku: string;
  /** Option value slug per axis; empty for a single-variant product. */
  options: Partial<Record<OptionKey, string>>;
  /** Kopecks per piece; 0 for kits (they hold no stock yet). */
  baseCost: bigint;
  /** Selling price in kopecks (a multiple of 100); null leaves the variant unpriced. */
  price: bigint | null;
  /** Relative demand: drives the level a store keeps. */
  popularity: number;
}

export interface BouquetDraft {
  kitType: 'stocked' | 'made_to_order';
  /** Occasion taxon slugs. */
  occasions: string[];
  /** Pieces per kit of size M, by the SKU of the component variant. */
  components: { sku: string; qty: number }[];
}

export interface ProductDraft {
  name: string;
  /** English name, written as the `en` translation of some products. */
  nameEn: string;
  slug: string;
  /** SKU of the master variant (the only variant of a simple product). */
  sku: string;
  status: 'draft' | 'active';
  group: StockGroup | 'bouquets';
  /** Category taxon path, e.g. `flowers.roses`. */
  taxon: string;
  perishable: boolean;
  shelfLifeDays: number | null;
  /** Option types the product varies by; empty for a single variant. */
  optionKeys: OptionKey[];
  /** One entry for a simple product (the master), otherwise the sellable variants. */
  variants: VariantDraft[];
  bouquet?: BouquetDraft;
}

/** Product counts per group and how many variants a flower product may have. */
interface CatalogSize {
  flowers: number;
  greenery: number;
  packaging: number;
  gifts: number;
  plants: number;
  bouquets: number;
  flowerVariantCap: number;
}

const SIZES: Record<ProfileName, CatalogSize> = {
  tiny: {
    flowers: 6,
    greenery: 2,
    packaging: 2,
    gifts: 2,
    plants: 1,
    bouquets: 3,
    flowerVariantCap: 5,
  },
  demo: {
    flowers: 40,
    greenery: 8,
    packaging: 8,
    gifts: 10,
    plants: 8,
    bouquets: 16,
    flowerVariantCap: 8,
  },
  volume: {
    flowers: 360,
    greenery: 30,
    packaging: 30,
    gifts: 50,
    plants: 50,
    bouquets: 80,
    flowerVariantCap: 9,
  },
};

const DRAFT_SHARE = 0.05;

const BOUQUET_THEMES: [name: string, slug: string][] = [
  ['Ніжність', 'tenderness'],
  ['Ранкова роса', 'morning-dew'],
  ['Літній вітер', 'summer-wind'],
  ['Королівський', 'royal'],
  ['Пелюстка', 'petal'],
  ['Сонячний', 'sunny'],
  ['Мрія', 'dream'],
  ['Романтика', 'romance'],
  ['Аврора', 'aurora'],
  ['Весняний', 'spring'],
  ['Оксамит', 'velvet'],
  ['Єдність', 'unity'],
];

/** M = 100 %, S ≈ 60 %, L ≈ 160 % of the recipe; at least one piece. */
export function scaleQty(qty: number, size: BouquetSize): number {
  const factor = size === 's' ? 0.6 : size === 'l' ? 1.6 : 1;
  return Math.max(1, Math.round(qty * factor));
}

/** Species round-robin by cultivar number, so a short list covers many species. */
function entries(species: Species[]): { species: Species; index: number }[] {
  const longest = Math.max(...species.map((s) => s.cultivars.length));
  const list: { species: Species; index: number }[] = [];
  for (let index = 0; index < longest; index++) {
    for (const s of species)
      if (s.cultivars[index]) list.push({ species: s, index });
  }
  return list;
}

function kopecks(random: Random, [min, max]: [number, number]): bigint {
  return BigInt(Math.round(random.int(min, max) / 50) * 50);
}

function costOf(base: bigint, factor: number): bigint {
  return BigInt(Math.round((Number(base) * factor) / 10) * 10);
}

/** Variant axes of a species: colour × length, colour, length, size or none. */
function axes(
  species: Species,
  cap: number,
): {
  options: Partial<Record<OptionKey, string>>;
  suffix: string;
  factor: number;
}[] {
  const colours = species.colours ?? [];
  const lengths = (species.lengths ?? []).map(String);
  const sizes = species.sizes ? ['s', 'm', 'l'] : [];
  const sizeFactor: Record<string, number> = { s: 0.7, m: 1, l: 1.4 };
  const lengthFactor = (l: string) => Math.max(0.5, Number(l) / 60);
  const combos: ReturnType<typeof axes> = [];
  if (sizes.length) {
    for (const s of sizes) {
      combos.push({
        options: { size: s },
        suffix: s.toUpperCase(),
        factor: sizeFactor[s],
      });
    }
  } else if (colours.length && lengths.length) {
    for (const colour of colours) {
      for (const length of lengths) {
        combos.push({
          options: { colour, length },
          suffix: `${colour.toUpperCase()}-${length}`,
          factor: lengthFactor(length),
        });
      }
    }
  } else if (colours.length) {
    for (const colour of colours) {
      combos.push({
        options: { colour },
        suffix: colour.toUpperCase(),
        factor: 1,
      });
    }
  } else if (lengths.length) {
    for (const length of lengths) {
      combos.push({
        options: { length },
        suffix: length,
        factor: lengthFactor(length),
      });
    }
  }
  return combos.slice(0, cap);
}

function buildProducts(
  species: Species[],
  count: number,
  random: Random,
  cap: number,
): ProductDraft[] {
  const list = entries(species);
  return Array.from({ length: count }, (_, n) => {
    const { species: s, index } = list[n % list.length];
    const series = Math.floor(n / list.length);
    const [cultivar, cultivarSlug] = s.cultivars[index];
    const tag = series ? `-s${series + 1}` : '';
    const sku = `${s.sku}-${cultivarSlug.toUpperCase()}${tag.toUpperCase()}`;
    const base = kopecks(random, s.cost);
    const popularity = 0.3 + random.next() ** 2 * 2.7;
    const combos = axes(s, cap);
    const optionKeys = [
      ...new Set(combos.flatMap((c) => Object.keys(c.options) as OptionKey[])),
    ];
    const variants: VariantDraft[] = combos.length
      ? combos.map((c, i) => ({
          sku: `${sku}-${c.suffix}`,
          options: c.options,
          baseCost: costOf(base, c.factor),
          price: null,
          popularity: popularity / (1 + 0.25 * i),
        }))
      : [{ sku, options: {}, baseCost: base, price: null, popularity }];
    return {
      name: `${s.name} ${cultivar}${series ? ` №${series + 1}` : ''}`,
      nameEn: `${humanize(s.slug)} ${cultivar}${series ? ` No. ${series + 1}` : ''}`,
      slug: `${s.slug}-${cultivarSlug}${tag}`,
      sku,
      status: random.chance(DRAFT_SHARE) ? 'draft' : 'active',
      group: s.group,
      taxon: s.taxon,
      perishable: s.shelfLifeDays !== null,
      shelfLifeDays: s.shelfLifeDays,
      optionKeys,
      variants,
    };
  });
}

function buildBouquets(
  count: number,
  random: Random,
  pools: { flowers: string[]; greenery: string[]; packaging: string[] },
): ProductDraft[] {
  return Array.from({ length: count }, (_, n) => {
    const [theme, themeSlug] = BOUQUET_THEMES[n % BOUQUET_THEMES.length];
    const series = Math.floor(n / BOUQUET_THEMES.length);
    const kind = n % 4 === 3 ? 'wedding' : n % 4 === 0 ? 'mono' : 'mixed';
    const flowerCount = kind === 'mono' ? 1 : random.int(2, 4);
    const components = [
      ...random
        .sample(pools.flowers, flowerCount)
        .map((sku) => ({ sku, qty: random.int(3, 15) })),
      ...random
        .sample(pools.greenery, random.int(1, 2))
        .map((sku) => ({ sku, qty: random.int(1, 3) })),
      ...random
        .sample(pools.packaging, random.int(1, 2))
        .map((sku) => ({ sku, qty: 1 })),
    ];
    const sku = `BQ-${String(n + 1).padStart(4, '0')}`;
    return {
      name: `Букет «${theme}»${series ? ` №${series + 1}` : ''}`,
      nameEn: `Bouquet “${humanize(themeSlug)}”${series ? ` No. ${series + 1}` : ''}`,
      slug: `bouquet-${themeSlug}${series ? `-${series + 1}` : ''}`,
      sku,
      status: random.chance(DRAFT_SHARE) ? 'draft' : 'active',
      group: 'bouquets',
      taxon: `bouquets.${kind}`,
      perishable: false,
      shelfLifeDays: null,
      optionKeys: ['size'],
      variants: (['s', 'm', 'l'] as const).map((size) => ({
        sku: `${sku}-${size.toUpperCase()}`,
        options: { size },
        baseCost: 0n,
        price: null,
        popularity: 1,
      })),
      bouquet: {
        kitType: n % 3 === 0 ? 'stocked' : 'made_to_order',
        occasions: random
          .sample(OCCASIONS, random.int(1, 3))
          .map(([, slug]) => slug),
        components: components.slice(0, 8),
      },
    };
  });
}

/** Share of variants left without a price, to show that state. */
const UNPRICED_SHARE = 0.03;
/** Selling price = purchase cost times a markup in this range. */
const MARKUP: [number, number] = [1.8, 2.5];
/** A kit costs more than the sum of its components, by a factor in this range. */
const KIT_MARKUP: [number, number] = [1.15, 1.4];

/** Rounds up to whole currency units (100 kopecks), at least one unit. */
function wholeUnits(kopecks: number): bigint {
  return BigInt(Math.max(1, Math.ceil(kopecks / 100)) * 100);
}

/**
 * Sets `price` of every variant: ingredients get a markup over the cost, kits
 * a price above the sum of their components' prices; about 3 % stay unpriced.
 * Uses its own fork of the random generator, so it shifts nothing else.
 */
function assignPrices(products: ProductDraft[], random: Random): void {
  const priced = random.fork('prices');
  const reference = new Map<string, bigint>();
  for (const product of products) {
    if (product.bouquet) continue;
    for (const variant of product.variants) {
      const price = wholeUnits(
        Number(variant.baseCost) * priced.float(MARKUP[0], MARKUP[1]),
      );
      // Kits are built from the nominal price even when the variant stays unpriced.
      reference.set(variant.sku, price);
      variant.price = priced.chance(UNPRICED_SHARE) ? null : price;
    }
  }
  for (const product of products) {
    if (!product.bouquet) continue;
    const { components } = product.bouquet;
    for (const variant of product.variants) {
      const kitSize = variant.options.size as BouquetSize;
      const sum = components.reduce(
        (total, c) =>
          total + Number(reference.get(c.sku) ?? 0n) * scaleQty(c.qty, kitSize),
        0,
      );
      const price = wholeUnits(
        sum * priced.float(KIT_MARKUP[0], KIT_MARKUP[1]) + 1,
      );
      variant.price = priced.chance(UNPRICED_SHARE) ? null : price;
    }
  }
}

/** Every product of a catalog size, bouquets last (they use the other SKUs). */
export function buildCatalog(
  size: ProfileName,
  random: Random,
): ProductDraft[] {
  const s = SIZES[size];
  const flowers = buildProducts(
    FLOWER_SPECIES,
    s.flowers,
    random,
    s.flowerVariantCap,
  );
  const greenery = buildProducts(GREENERY_SPECIES, s.greenery, random, 1);
  const packaging = buildProducts(PACKAGING_SPECIES, s.packaging, random, 3);
  const gifts = buildProducts(GIFT_SPECIES, s.gifts, random, 1);
  const plants = buildProducts(PLANT_SPECIES, s.plants, random, 1);
  const skus = (products: ProductDraft[]) =>
    products
      .filter((p) => p.status === 'active')
      .flatMap((p) => p.variants.map((v) => v.sku));
  const bouquets = buildBouquets(s.bouquets, random, {
    flowers: skus(flowers),
    greenery: skus(greenery),
    packaging: skus(packaging),
  });
  const products = [
    ...flowers,
    ...greenery,
    ...packaging,
    ...gifts,
    ...plants,
    ...bouquets,
  ];
  assignPrices(products, random);
  return products;
}
