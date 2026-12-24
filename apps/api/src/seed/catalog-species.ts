import type { StockGroup } from './network-data.js';

/** Option axes of the catalog: colour, stem length, bouquet size. */
export type OptionKey = 'colour' | 'length' | 'size';

export interface OptionValueDef {
  slug: string;
  name: string;
}

export const COLOURS: OptionValueDef[] = [
  { slug: 'red', name: 'Червоний' },
  { slug: 'white', name: 'Білий' },
  { slug: 'pink', name: 'Рожевий' },
  { slug: 'yellow', name: 'Жовтий' },
  { slug: 'orange', name: 'Помаранчевий' },
  { slug: 'purple', name: 'Фіолетовий' },
  { slug: 'cream', name: 'Кремовий' },
  { slug: 'burgundy', name: 'Бордовий' },
  { slug: 'peach', name: 'Персиковий' },
  { slug: 'blue', name: 'Блакитний' },
  { slug: 'green', name: 'Зелений' },
];

export const LENGTHS: OptionValueDef[] = [30, 35, 40, 50, 60, 70, 80, 90].map(
  (cm) => ({ slug: String(cm), name: `${cm} см` }),
);

export const SIZES: OptionValueDef[] = [
  { slug: 's', name: 'S' },
  { slug: 'm', name: 'M' },
  { slug: 'l', name: 'L' },
];

export const OPTION_TYPES: {
  key: OptionKey;
  name: string;
  slug: string;
  values: OptionValueDef[];
}[] = [
  { key: 'colour', name: 'Колір', slug: 'colour', values: COLOURS },
  {
    key: 'length',
    name: 'Довжина стебла',
    slug: 'stem-length',
    values: LENGTHS,
  },
  { key: 'size', name: 'Розмір', slug: 'size', values: SIZES },
];

/** Category tree: `slug` is unique among siblings; paths are dot-joined. */
export const CATEGORY_TREE: {
  name: string;
  slug: string;
  children: [name: string, slug: string][];
}[] = [
  {
    name: 'Квіти',
    slug: 'flowers',
    children: [
      ['Троянди', 'roses'],
      ['Хризантеми', 'chrysanthemums'],
      ['Тюльпани', 'tulips'],
      ['Півонії', 'peonies'],
      ['Гортензії', 'hydrangeas'],
      ['Інші квіти', 'other-flowers'],
    ],
  },
  { name: 'Зелень', slug: 'greenery', children: [] },
  {
    name: 'Букети',
    slug: 'bouquets',
    children: [
      ['Монобукети', 'mono'],
      ['Збірні', 'mixed'],
      ['Весільні', 'wedding'],
    ],
  },
  { name: 'Рослини в горщиках', slug: 'potted-plants', children: [] },
  { name: 'Пакування', slug: 'packaging', children: [] },
  { name: 'Подарунки', slug: 'gifts', children: [] },
];

export const OCCASIONS: [name: string, slug: string][] = [
  ['День народження', 'birthday'],
  ['Кохання', 'love'],
  ['Весілля', 'wedding'],
  ['Подяка', 'thanks'],
  ['Вибачення', 'apology'],
];

/** The line of text under an occasion on the storefront, by slug. */
export const OCCASION_TEXTS: Record<string, string> = {
  birthday: 'Яскраві букети, композиції та невеликі подарунки',
  love: 'Троянди й ніжні букети для близької людини',
  wedding: 'Букети нареченої та квіти для гостей',
  thanks: 'Стримані букети, щоб сказати «дякую»',
  apology: 'Ніжні квіти, коли складно знайти слова',
};

/** A kind of goods; one product per cultivar (and per series number). */
export interface Species {
  group: StockGroup;
  name: string;
  slug: string;
  sku: string;
  /** Taxon path in the category taxonomy. */
  taxon: string;
  /** Cut flowers and greenery wilt after this many days; null for the rest. */
  shelfLifeDays: number | null;
  /** Unit cost range in kopecks. */
  cost: [number, number];
  cultivars: [name: string, slug: string][];
  /** Colour variants (one variant per colour). */
  colours?: string[];
  /** Stem length variants (crossed with colours when both are given). */
  lengths?: number[];
  /** Size S/M/L variants (hat boxes). */
  sizes?: boolean;
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const cultivars = (...names: string[]): [string, string][] =>
  names.map((n) => [n, slugOf(n)]);

export const FLOWER_SPECIES: Species[] = [
  {
    group: 'flowers',
    name: 'Троянда',
    slug: 'rose',
    sku: 'ROSE',
    taxon: 'flowers.roses',
    shelfLifeDays: 7,
    cost: [4000, 9000],
    cultivars: cultivars(
      'Explorer',
      'Freedom',
      'Red Naomi',
      'Avalanche',
      'Mondial',
      'Pink Floyd',
      'Vendela',
      'Tiffany',
      'Sweet Unique',
      'Topaz',
      'Deep Purple',
      'Cherry Brandy',
    ),
    lengths: [40, 50, 60, 70, 80],
  },
  {
    group: 'flowers',
    name: 'Кущова троянда',
    slug: 'spray-rose',
    sku: 'SPRAY',
    taxon: 'flowers.roses',
    shelfLifeDays: 6,
    cost: [3500, 6000],
    cultivars: cultivars(
      'Bombastic',
      'Lovely Lydia',
      'Silva Pink',
      'Babe',
      'Cream Gracia',
      'Sahara',
    ),
    colours: ['pink', 'white', 'cream', 'peach', 'yellow'],
    lengths: [50, 60],
  },
  {
    group: 'flowers',
    name: 'Хризантема',
    slug: 'chrysanthemum',
    sku: 'CHRYS',
    taxon: 'flowers.chrysanthemums',
    shelfLifeDays: 10,
    cost: [3000, 5500],
    cultivars: cultivars(
      'Baltika',
      'Anastasia',
      'Bacardi',
      'Zembla',
      'Santini',
      'Delianne',
    ),
    colours: ['white', 'yellow', 'pink', 'green', 'purple', 'orange'],
    lengths: [60, 70],
  },
  {
    group: 'flowers',
    name: 'Тюльпан',
    slug: 'tulip',
    sku: 'TULIP',
    taxon: 'flowers.tulips',
    shelfLifeDays: 5,
    cost: [1800, 3500],
    cultivars: cultivars(
      'Strong Gold',
      'Pink Impression',
      'Barcelona',
      'Leen van der Mark',
      'Apeldoorn',
      'Queen of Night',
    ),
    colours: ['red', 'yellow', 'pink', 'white', 'purple'],
    lengths: [35, 40],
  },
  {
    group: 'flowers',
    name: 'Півонія',
    slug: 'peony',
    sku: 'PEONY',
    taxon: 'flowers.peonies',
    shelfLifeDays: 5,
    cost: [9000, 16000],
    cultivars: cultivars(
      'Sarah Bernhardt',
      'Karl Rosenfield',
      'Duchesse de Nemours',
      'Red Charm',
      'Coral Charm',
    ),
    colours: ['pink', 'white', 'red', 'peach'],
  },
  {
    group: 'flowers',
    name: 'Гортензія',
    slug: 'hydrangea',
    sku: 'HYDR',
    taxon: 'flowers.hydrangeas',
    shelfLifeDays: 8,
    cost: [7000, 12000],
    cultivars: cultivars(
      'Magical',
      'Annabelle',
      'Hovaria',
      'Vanilla Strawberry',
      'Limelight',
    ),
    colours: ['white', 'blue', 'pink', 'green', 'purple'],
  },
  {
    group: 'flowers',
    name: 'Альстромерія',
    slug: 'alstroemeria',
    sku: 'ALSTR',
    taxon: 'flowers.other-flowers',
    shelfLifeDays: 10,
    cost: [2500, 4500],
    cultivars: cultivars('Virginia', 'Orange Queen', 'Sweet Laura', 'Rebecca'),
    colours: ['pink', 'orange', 'white', 'yellow', 'purple', 'red'],
    lengths: [60, 70, 80],
  },
  {
    group: 'flowers',
    name: 'Еустома',
    slug: 'eustoma',
    sku: 'EUST',
    taxon: 'flowers.other-flowers',
    shelfLifeDays: 8,
    cost: [4500, 7000],
    cultivars: cultivars('Rosita', 'ABC', 'Mariachi', 'Alissa'),
    colours: ['white', 'pink', 'purple', 'cream', 'blue'],
    lengths: [50, 60, 70],
  },
  {
    group: 'flowers',
    name: 'Гербера',
    slug: 'gerbera',
    sku: 'GERB',
    taxon: 'flowers.other-flowers',
    shelfLifeDays: 7,
    cost: [2500, 4500],
    cultivars: cultivars('Mini', 'Kimsey', 'Rosalin', 'Intense'),
    colours: ['red', 'yellow', 'orange', 'pink', 'white', 'cream'],
    lengths: [40, 50],
  },
  {
    group: 'flowers',
    name: 'Лілія',
    slug: 'lily',
    sku: 'LILY',
    taxon: 'flowers.other-flowers',
    shelfLifeDays: 8,
    cost: [6000, 9000],
    cultivars: cultivars('Siberia', 'Tiber', 'Stargazer', 'Roma'),
    colours: ['white', 'pink', 'orange', 'yellow'],
    lengths: [60, 70, 80],
  },
  {
    group: 'flowers',
    name: 'Гвоздика',
    slug: 'carnation',
    sku: 'CARN',
    taxon: 'flowers.other-flowers',
    shelfLifeDays: 10,
    cost: [2000, 3500],
    cultivars: cultivars('Moon', 'Cherry', 'Gaudina', 'Solomio'),
    colours: ['red', 'white', 'pink', 'burgundy', 'yellow'],
    lengths: [50, 60],
  },
];

function simple(
  group: StockGroup,
  taxon: string,
  shelfLifeDays: number | null,
  name: string,
  slug: string,
  sku: string,
  cost: [number, number],
  models: string[],
): Species {
  return {
    group,
    name,
    slug,
    sku,
    taxon,
    shelfLifeDays,
    cost,
    cultivars: cultivars(...models),
  };
}

export const GREENERY_SPECIES: Species[] = [
  simple(
    'greenery',
    'greenery',
    12,
    'Евкаліпт',
    'eucalyptus',
    'EUCA',
    [2000, 5000],
    ['Cinerea', 'Populus', 'Parvifolia', 'Spiral'],
  ),
  simple(
    'greenery',
    'greenery',
    14,
    'Рускус',
    'ruscus',
    'RUSC',
    [2200, 4000],
    ['Italian', 'Israeli'],
  ),
  simple(
    'greenery',
    'greenery',
    10,
    'Фісташка',
    'pistachio',
    'PIST',
    [2500, 4500],
    ['Green', 'Variegated'],
  ),
  simple(
    'greenery',
    'greenery',
    12,
    'Салал',
    'salal',
    'SALAL',
    [2000, 3500],
    ['Classic', 'Large'],
  ),
];

export const GIFT_SPECIES: Species[] = [
  simple(
    'gifts',
    'gifts',
    null,
    'Листівка',
    'card',
    'CARD',
    [5000, 9000],
    ['Classic', 'Love', 'Birthday', 'Thanks'],
  ),
  simple(
    'gifts',
    'gifts',
    null,
    'Свічка ароматична',
    'candle',
    'CANDLE',
    [15000, 30000],
    ['Vanilla', 'Lavender', 'Cedar', 'Peony'],
  ),
  simple(
    'gifts',
    'gifts',
    null,
    'М’яка іграшка',
    'plush',
    'PLUSH',
    [20000, 40000],
    ['Bear', 'Bunny', 'Cat', 'Heart'],
  ),
  simple(
    'gifts',
    'gifts',
    null,
    'Цукерки',
    'chocolate',
    'CHOC',
    [12000, 25000],
    ['Assorted', 'Dark', 'Milk'],
  ),
];

export const PLANT_SPECIES: Species[] = [
  simple(
    'plants',
    'potted-plants',
    null,
    'Орхідея фаленопсис',
    'orchid',
    'ORCH',
    [35000, 90000],
    ['White', 'Pink', 'Purple', 'Yellow'],
  ),
  simple(
    'plants',
    'potted-plants',
    null,
    'Фікус',
    'ficus',
    'FICUS',
    [30000, 80000],
    ['Benjamina', 'Elastica', 'Lyrata'],
  ),
  simple(
    'plants',
    'potted-plants',
    null,
    'Монстера',
    'monstera',
    'MONST',
    [40000, 120000],
    ['Deliciosa', 'Adansonii'],
  ),
  simple(
    'plants',
    'potted-plants',
    null,
    'Замійокулькас',
    'zamioculcas',
    'ZAMI',
    [25000, 70000],
    ['Classic', 'Raven'],
  ),
  simple(
    'plants',
    'potted-plants',
    null,
    'Сукулент',
    'succulent',
    'SUCC',
    [20000, 45000],
    ['Mix', 'Echeveria', 'Haworthia'],
  ),
  simple(
    'plants',
    'potted-plants',
    null,
    'Спатифілум',
    'spathiphyllum',
    'SPATH',
    [30000, 60000],
    ['Sensation', 'Chopin'],
  ),
];

export const PACKAGING_SPECIES: Species[] = [
  simple(
    'packaging',
    'packaging',
    null,
    'Крафт-папір',
    'kraft-paper',
    'KRAFT',
    [1500, 3000],
    ['Brown', 'Grey', 'White'],
  ),
  simple(
    'packaging',
    'packaging',
    null,
    'Матова плівка',
    'matte-film',
    'FILM',
    [2000, 4000],
    ['Clear', 'Frosted', 'Pastel'],
  ),
  {
    ...simple(
      'packaging',
      'packaging',
      null,
      'Атласна стрічка',
      'satin-ribbon',
      'RIBBON',
      [1500, 2500],
      ['25 mm', '50 mm'],
    ),
    colours: ['red', 'white', 'pink', 'cream', 'burgundy'],
  },
  {
    ...simple(
      'packaging',
      'packaging',
      null,
      'Капелюшна коробка',
      'hat-box',
      'HATBOX',
      [6000, 12000],
      ['Round', 'Heart', 'Square'],
    ),
    sizes: true,
  },
  simple(
    'packaging',
    'packaging',
    null,
    'Флористична сітка',
    'floral-mesh',
    'MESH',
    [3000, 6000],
    ['Gold', 'Silver', 'Natural'],
  ),
];
