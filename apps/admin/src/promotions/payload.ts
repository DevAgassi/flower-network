import { currencyFractionDigits, minorToDecimal } from '@flower/i18n';
import { receivedAtForSave, toDateTimeLocal } from '#/documents/datetime';
import { parseCost } from '#/documents/money';
import type { Promotion, PromotionInput } from '#/server/promotions.functions';

/** Mirrors `MAX_RULE_IDS` of the API. */
export const MAX_RULE_IDS = 100;

export type DiscountMode = 'percent' | 'amount';

export type RuleType = 'item_total' | 'product' | 'taxon' | 'location';
export type ActionType = 'order_discount' | 'line_discount' | 'free_shipping';

export const RULE_TYPES: readonly RuleType[] = [
  'item_total',
  'product',
  'taxon',
  'location',
];
export const ACTION_TYPES: readonly ActionType[] = [
  'order_discount',
  'line_discount',
  'free_shipping',
];

/** A condition as the form holds it: money as typed text, lists as ids. */
export type RuleFields =
  | { type: 'item_total'; minAmount: string }
  | { type: 'product'; productIds: string[] }
  | { type: 'taxon'; taxonIds: string[] }
  | { type: 'location'; locationIds: string[] };

/** A reward as the form holds it: a discount is a percent or an amount (per unit for a line discount), typed as text. */
export type ActionFields =
  | { type: 'order_discount'; mode: DiscountMode; value: string }
  | { type: 'line_discount'; mode: DiscountMode; value: string }
  | { type: 'free_shipping' };

export interface PromotionFields {
  name: string;
  description: string;
  active: boolean;
  /** `datetime-local` text; '' = no start. */
  startsAt: string;
  expiresAt: string;
  /** Whole number as text; '' = unlimited. */
  usageLimit: string;
  rules: RuleFields[];
  actions: ActionFields[];
}

/** What is wrong with the form, as keys of `promotions.problems`. */
export type PromotionProblem =
  | 'name'
  | 'description'
  | 'period'
  | 'usageLimit'
  | 'minAmount'
  | 'minAmountTooLarge'
  | 'percent'
  | 'amount'
  | 'amountTooLarge'
  | 'ids'
  | 'duplicate'
  | 'noActions';

/** The ISO values of a saved promotion: kept while the field still shows them (the field has no seconds). */
export type SavedPeriod = { startsAt: string | null; expiresAt: string | null };

export function emptyFields(): PromotionFields {
  return {
    name: '',
    description: '',
    active: true,
    startsAt: '',
    expiresAt: '',
    usageLimit: '',
    rules: [],
    actions: [],
  };
}

function amountText(minor: string, currency: string): string {
  return minorToDecimal(BigInt(minor), currencyFractionDigits(currency));
}

/** Form values of a saved promotion, or an empty form. Order of rules and actions is kept. */
export function fieldsOf(
  promotion: Promotion | undefined,
  currency: string,
): PromotionFields {
  if (!promotion) return emptyFields();
  return {
    name: promotion.name,
    description: promotion.description ?? '',
    active: promotion.active,
    startsAt: promotion.startsAt ? toDateTimeLocal(promotion.startsAt) : '',
    expiresAt: promotion.expiresAt ? toDateTimeLocal(promotion.expiresAt) : '',
    usageLimit:
      promotion.usageLimit === null ? '' : String(promotion.usageLimit),
    rules: promotion.rules.map((rule): RuleFields => {
      switch (rule.type) {
        case 'item_total':
          return {
            type: 'item_total',
            minAmount: amountText(rule.minAmount, currency),
          };
        case 'product':
          return { type: 'product', productIds: [...rule.productIds] };
        case 'taxon':
          return { type: 'taxon', taxonIds: [...rule.taxonIds] };
        case 'location':
          return { type: 'location', locationIds: [...rule.locationIds] };
      }
    }),
    actions: promotion.actions.map((action): ActionFields => {
      switch (action.type) {
        case 'free_shipping':
          return { type: 'free_shipping' };
        case 'order_discount':
          return action.percent !== undefined
            ? {
                type: 'order_discount',
                mode: 'percent',
                value: String(action.percent),
              }
            : {
                type: 'order_discount',
                mode: 'amount',
                value: amountText(action.amount ?? '0', currency),
              };
        case 'line_discount':
          return action.percent !== undefined
            ? {
                type: 'line_discount',
                mode: 'percent',
                value: String(action.percent),
              }
            : {
                type: 'line_discount',
                mode: 'amount',
                value: amountText(action.amountPerUnit ?? '0', currency),
              };
      }
    }),
  };
}

/** The types of `all` that `present` does not hold yet; the "add" menu offers only those. */
export function missingTypes<T extends string>(
  all: readonly T[],
  present: readonly { type: T }[],
): T[] {
  return all.filter((type) => !present.some((item) => item.type === type));
}

/** A new empty condition of a type. */
export function newRule(type: RuleType): RuleFields {
  switch (type) {
    case 'item_total':
      return { type, minAmount: '' };
    case 'product':
      return { type, productIds: [] };
    case 'taxon':
      return { type, taxonIds: [] };
    case 'location':
      return { type, locationIds: [] };
  }
}

/** A new empty reward of a type. */
export function newAction(type: ActionType): ActionFields {
  return type === 'free_shipping'
    ? { type }
    : { type, mode: 'percent', value: '' };
}

const WHOLE = /^[0-9]+$/;

/** Whole percent 1–100, or null. */
export function parsePercent(text: string): number | null {
  const value = text.trim();
  if (!WHOLE.test(value)) return null;
  const percent = Number(value);
  return percent >= 1 && percent <= 100 ? percent : null;
}

/** Whole number >= 1 that fits a safe integer, or null. */
export function parseUsageLimit(text: string): number | null {
  const value = text.trim();
  if (!WHOLE.test(value)) return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit >= 1 ? limit : null;
}

export type BuildResult =
  | { ok: true; body: PromotionInput }
  | { ok: false; problems: PromotionProblem[] };

/**
 * Form values → the API body, or the problems found (each at most once). The
 * checks mirror the contract; the API repeats them. `saved` keeps the original
 * ISO of an unchanged date field.
 */
export function toBody(
  fields: PromotionFields,
  currency: string,
  saved?: SavedPeriod,
): BuildResult {
  const problems = new Set<PromotionProblem>();

  const name = fields.name.trim();
  if (name.length < 1 || name.length > 120) problems.add('name');

  const description = fields.description.trim();
  if (description.length > 2000) problems.add('description');

  const startsAt = receivedAtForSave(fields.startsAt, saved?.startsAt);
  const expiresAt = receivedAtForSave(fields.expiresAt, saved?.expiresAt);
  if (
    startsAt &&
    expiresAt &&
    new Date(startsAt).getTime() >= new Date(expiresAt).getTime()
  ) {
    problems.add('period');
  }

  let usageLimit: number | null = null;
  if (fields.usageLimit.trim() !== '') {
    usageLimit = parseUsageLimit(fields.usageLimit);
    if (usageLimit === null) problems.add('usageLimit');
  }

  const money = (
    text: string,
    tooLarge: PromotionProblem,
    bad: PromotionProblem,
  ) => {
    const parsed = parseCost(text, currency);
    if (!parsed.ok) {
      problems.add(parsed.problem === 'tooLarge' ? tooLarge : bad);
      return null;
    }
    if (parsed.amount <= 0n) {
      problems.add(bad);
      return null;
    }
    return parsed.amount.toString();
  };

  const rules: PromotionInput['rules'] = [];
  for (const rule of fields.rules) {
    switch (rule.type) {
      case 'item_total': {
        const minAmount = money(
          rule.minAmount,
          'minAmountTooLarge',
          'minAmount',
        );
        if (minAmount !== null) rules.push({ type: 'item_total', minAmount });
        break;
      }
      case 'product':
        if (!validIds(rule.productIds)) problems.add('ids');
        else rules.push({ type: 'product', productIds: rule.productIds });
        break;
      case 'taxon':
        if (!validIds(rule.taxonIds)) problems.add('ids');
        else rules.push({ type: 'taxon', taxonIds: rule.taxonIds });
        break;
      case 'location':
        if (!validIds(rule.locationIds)) problems.add('ids');
        else rules.push({ type: 'location', locationIds: rule.locationIds });
        break;
    }
  }

  const actions: PromotionInput['actions'] = [];
  for (const action of fields.actions) {
    if (action.type === 'free_shipping') {
      actions.push({ type: 'free_shipping' });
      continue;
    }
    if (action.mode === 'percent') {
      const percent = parsePercent(action.value);
      if (percent === null) problems.add('percent');
      else actions.push({ type: action.type, percent });
    } else {
      const amount = money(action.value, 'amountTooLarge', 'amount');
      if (amount === null) continue;
      actions.push(
        action.type === 'order_discount'
          ? { type: 'order_discount', amount }
          : { type: 'line_discount', amountPerUnit: amount },
      );
    }
  }
  if (fields.actions.length === 0) problems.add('noActions');
  if (hasDuplicateType(fields.rules) || hasDuplicateType(fields.actions)) {
    problems.add('duplicate');
  }

  if (problems.size > 0) return { ok: false, problems: [...problems] };
  return {
    ok: true,
    body: {
      name,
      description: description === '' ? null : description,
      active: fields.active,
      startsAt,
      expiresAt,
      usageLimit,
      rules,
      actions,
    },
  };
}

function validIds(ids: readonly string[]): boolean {
  return ids.length >= 1 && ids.length <= MAX_RULE_IDS;
}

function hasDuplicateType(items: readonly { type: string }[]): boolean {
  return new Set(items.map((item) => item.type)).size !== items.length;
}
