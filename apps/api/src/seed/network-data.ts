import type { OpeningHours } from '../locations/locations.contract.js';
import type { NewLocation } from '../locations/locations.service.js';
import type { NewSupplier } from '../procurement/suppliers.service.js';
import type { SeedProfile } from './profiles.js';
import type { Random } from './random.js';
import { DISTRICTS_EN, WAREHOUSE_NAMES_EN } from './translations-en.js';

/** What a supplier delivers; the history plans receipts per group. */
export type StockGroup =
  'flowers' | 'greenery' | 'packaging' | 'gifts' | 'plants';

export const STOCK_GROUPS: readonly StockGroup[] = [
  'flowers',
  'greenery',
  'packaging',
  'gifts',
  'plants',
];

const DISTRICTS = [
  'Поділ',
  'Печерськ',
  'Оболонь',
  'Позняки',
  'Троєщина',
  'Лівобережна',
  'Либідська',
  'Академмістечко',
  'Теремки',
  'Деміївка',
  'Святошин',
  'Борщагівка',
  'Осокорки',
  'Харківська',
  'Лук’янівка',
  'Шулявка',
  'Нивки',
  'Виноградар',
  'Видубичі',
  'Русанівка',
];

const WAREHOUSE_NAMES = [
  'Склад Центральний',
  'Склад Лівий берег',
  'Склад Південний',
];

export const STREETS = [
  'вул. Хрещатик',
  'вул. Саксаганського',
  'просп. Перемоги',
  'вул. Васильківська',
  'просп. Героїв Сталінграда',
  'вул. Княжий Затон',
  'вул. Оболонська',
  'вул. Милославська',
  'вул. Шевченка',
  'бульв. Лесі Українки',
  'вул. Сурікова',
  'вул. Пирогівський шлях',
  'вул. Берковецька',
  'вул. Бережанська',
  'просп. Науки',
  'вул. Київська',
];

const STORE_HOURS: OpeningHours[] = [
  ...[1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    opens: '08:00',
    closes: '21:00',
  })),
  { weekday: 7, opens: '09:00', closes: '20:00' },
];

const WAREHOUSE_HOURS: OpeningHours[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  opens: '06:00',
  closes: '18:00',
}));

/** Stores are named by district; numbered when the list of districts wraps. */
export function storeName(index: number, english = false): string {
  const districts = english ? DISTRICTS_EN : DISTRICTS;
  const district = districts[index % districts.length];
  const round = Math.floor(index / districts.length);
  const name = english ? `Flowers ${district}` : `Квіти ${district}`;
  return round === 0 ? name : `${name} ${round + 1}`;
}

export function warehouseName(index: number, english = false): string {
  const names = english ? WAREHOUSE_NAMES_EN : WAREHOUSE_NAMES;
  const base = names[index % names.length];
  return index < names.length
    ? base
    : `${base} ${Math.floor(index / names.length) + 1}`;
}

/**
 * Delivery zones of every store (FUL-02): radius bands with a cost and a
 * minimum goods total, minor units of the network currency.
 */
export const DELIVERY_ZONES = [
  { radiusM: 3000, cost: 8000n, minOrderTotal: 0n },
  { radiusM: 7000, cost: 15000n, minOrderTotal: 50000n },
  { radiusM: 12000, cost: 25000n, minOrderTotal: 100000n },
] as const;

/**
 * Delivery schedule of every store (FUL-03): Monday to Saturday five
 * two-hour windows, Sunday two three-hour ones, wall clock of the network
 * time zone.
 */
export const DELIVERY_SCHEDULE = [
  ...[1, 2, 3, 4, 5, 6].flatMap((weekday) =>
    [
      ['10:00', '12:00'],
      ['12:00', '14:00'],
      ['14:00', '16:00'],
      ['16:00', '18:00'],
      ['18:00', '20:00'],
    ].map(([startsAt, endsAt]) => ({
      weekday,
      startsAt: startsAt!,
      endsAt: endsAt!,
      capacity: 4,
    })),
  ),
  { weekday: 7, startsAt: '11:00', endsAt: '14:00', capacity: 3 },
  { weekday: 7, startsAt: '14:00', endsAt: '17:00', capacity: 3 },
];

function point(random: Random): { latitude: number; longitude: number } {
  return {
    latitude: Number(random.float(50.36, 50.53).toFixed(6)),
    longitude: Number(random.float(30.38, 30.73).toFixed(6)),
  };
}

function phone(random: Random): string {
  return `+380 44 ${random.int(200, 599)} ${random.int(10, 99)} ${random.int(10, 99)}`;
}

function address(random: Random): string {
  return `${random.pick(STREETS)}, ${random.int(1, 140)}, Київ`;
}

/**
 * Warehouses first, then stores; names and addresses are fictional.
 * `nameEn` is the English name (the address stays untranslated, so it shows
 * the per-field fallback).
 */
export function buildLocations(
  profile: SeedProfile,
  random: Random,
): (NewLocation & { nameEn: string })[] {
  const warehouses = Array.from({ length: profile.warehouses }, (_, i) => ({
    name: warehouseName(i),
    nameEn: warehouseName(i, true),
    kind: 'warehouse' as const,
    address: address(random),
    ...point(random),
    phone: phone(random),
    hours: WAREHOUSE_HOURS,
  }));
  const stores = Array.from({ length: profile.stores }, (_, i) => ({
    name: storeName(i),
    nameEn: storeName(i, true),
    kind: 'store' as const,
    address: address(random),
    ...point(random),
    phone: phone(random),
    hours: STORE_HOURS,
  }));
  return [...warehouses, ...stores];
}

const FIRST_NAMES = [
  'Олена',
  'Марія',
  'Ірина',
  'Наталія',
  'Софія',
  'Анна',
  'Катерина',
  'Оксана',
  'Дарина',
  'Вікторія',
  'Андрій',
  'Олексій',
  'Дмитро',
  'Максим',
  'Богдан',
  'Тарас',
];

const LAST_NAMES = [
  'Коваленко',
  'Шевченко',
  'Бондаренко',
  'Мельник',
  'Ткаченко',
  'Кравченко',
  'Олійник',
  'Савченко',
  'Лисенко',
  'Мороз',
  'Поліщук',
  'Гриценко',
];

/** A staff name; the surname is feminine only for feminine first names. */
export function staffName(random: Random): string {
  const first = random.pick(FIRST_NAMES);
  const last = random.pick(LAST_NAMES);
  const feminine = first.endsWith('а') || first.endsWith('я');
  const surname =
    feminine && last.endsWith('ий') ? `${last.slice(0, -2)}а` : last;
  return `${first} ${surname}`;
}

export interface SupplierDraft extends NewSupplier {
  groups: StockGroup[];
}

/** The first suppliers together cover every group, also for the smallest profile. */
const SUPPLIER_TEMPLATES: { name: string; groups: StockGroup[] }[] = [
  { name: 'Флора Імпорт', groups: ['flowers', 'greenery'] },
  { name: 'Еквадор Роуз Трейд', groups: ['flowers'] },
  { name: 'Пак-Декор', groups: ['packaging', 'gifts', 'plants'] },
  {
    name: 'Тепличне господарство Київщина',
    groups: ['flowers', 'greenery', 'plants'],
  },
  { name: 'Кераміка Плюс', groups: ['gifts', 'plants'] },
  { name: 'Голландський Букет', groups: ['flowers'] },
  { name: 'Зелений Світ', groups: ['greenery', 'plants'] },
  { name: 'Подарунковий Дім', groups: ['gifts', 'packaging'] },
];

const NUMBERED_PREFIXES = [
  'Оптова Флора',
  'Квітковий Опт',
  'Агро Букет',
  'Декор Опт',
];

const NUMBERED_GROUPS: StockGroup[][] = [
  ['flowers'],
  ['flowers', 'greenery'],
  ['packaging'],
  ['gifts', 'plants'],
];

export function buildSuppliers(
  profile: SeedProfile,
  random: Random,
): SupplierDraft[] {
  return Array.from({ length: profile.suppliers }, (_, i) => {
    const template = SUPPLIER_TEMPLATES[i];
    const extra = i - SUPPLIER_TEMPLATES.length;
    const name =
      template?.name ??
      `${NUMBERED_PREFIXES[extra % NUMBERED_PREFIXES.length]} №${i + 1}`;
    const groups =
      template?.groups ?? NUMBERED_GROUPS[extra % NUMBERED_GROUPS.length];
    return {
      name,
      groups,
      taxId: String(random.int(10_000_000, 99_999_999)),
      contactName: staffName(random),
      phone: phone(random),
      email: `orders${i + 1}@supplier${i + 1}.example`,
      address: address(random),
    };
  });
}
