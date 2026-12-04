import { describe, expect, it } from 'vitest';
import { toDateTimeLocal } from '#/documents/datetime';
import type { Promotion } from '#/server/promotions.functions';
import {
  type PromotionFields,
  emptyFields,
  fieldsOf,
  missingTypes,
  newAction,
  newRule,
  parsePercent,
  toBody,
} from './payload';

const ID_A = '0198a0b0-0000-7000-8000-000000000001';
const ID_B = '0198a0b0-0000-7000-8000-000000000002';

const valid = (patch: Partial<PromotionFields> = {}): PromotionFields => ({
  ...emptyFields(),
  name: ' Spring ',
  actions: [{ type: 'free_shipping' }],
  ...patch,
});

const promotion: Promotion = {
  id: ID_A,
  name: 'Spring',
  description: 'Text',
  active: true,
  startsAt: '2030-03-01T08:00:30.000Z',
  expiresAt: null,
  usageLimit: 10,
  usageCount: 0,
  codeCount: 0,
  rules: [
    { type: 'item_total', minAmount: '150000' },
    { type: 'product', productIds: [ID_A] },
    { type: 'taxon', taxonIds: [ID_B] },
    { type: 'location', locationIds: [ID_A, ID_B] },
  ],
  actions: [
    { type: 'order_discount', percent: 10 },
    { type: 'line_discount', amountPerUnit: '2550' },
    { type: 'free_shipping' },
  ],
  createdAt: '2030-01-01T00:00:00.000Z',
  updatedAt: '2030-01-01T00:00:00.000Z',
};

describe('toBody', () => {
  it('builds a minimal body', () => {
    expect(toBody(valid(), 'UAH')).toEqual({
      ok: true,
      body: {
        name: 'Spring',
        description: null,
        active: true,
        startsAt: null,
        expiresAt: null,
        usageLimit: null,
        rules: [],
        actions: [{ type: 'free_shipping' }],
      },
    });
  });

  it('builds every rule and action type with money in minor units', () => {
    const result = toBody(
      valid({
        description: ' About ',
        usageLimit: '25',
        rules: [
          { type: 'item_total', minAmount: '1 500,50' },
          { type: 'product', productIds: [ID_A] },
          { type: 'taxon', taxonIds: [ID_B] },
          { type: 'location', locationIds: [ID_A, ID_B] },
        ],
        actions: [
          { type: 'order_discount', mode: 'amount', value: '100' },
          { type: 'line_discount', mode: 'percent', value: '15' },
          { type: 'free_shipping' },
        ],
      }),
      'UAH',
    );
    expect(result).toMatchObject({
      ok: true,
      body: {
        description: 'About',
        usageLimit: 25,
        rules: [
          { type: 'item_total', minAmount: '150050' },
          { type: 'product', productIds: [ID_A] },
          { type: 'taxon', taxonIds: [ID_B] },
          { type: 'location', locationIds: [ID_A, ID_B] },
        ],
        actions: [
          { type: 'order_discount', amount: '10000' },
          { type: 'line_discount', percent: 15 },
          { type: 'free_shipping' },
        ],
      },
    });
  });

  it('maps a line discount amount to amountPerUnit', () => {
    const result = toBody(
      valid({
        actions: [{ type: 'line_discount', mode: 'amount', value: '2.50' }],
      }),
      'UAH',
    );
    expect(result).toMatchObject({
      ok: true,
      body: { actions: [{ type: 'line_discount', amountPerUnit: '250' }] },
    });
  });

  it('reports the problems of the contract', () => {
    const result = toBody(
      valid({
        name: '  ',
        description: 'x'.repeat(2001),
        startsAt: '2030-05-02T10:00',
        expiresAt: '2030-05-01T10:00',
        usageLimit: '0',
        rules: [
          { type: 'item_total', minAmount: '0' },
          { type: 'product', productIds: [] },
          { type: 'item_total', minAmount: '5' },
        ],
        actions: [
          { type: 'order_discount', mode: 'percent', value: '101' },
          { type: 'line_discount', mode: 'amount', value: 'abc' },
        ],
      }),
      'UAH',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect([...result.problems].sort()).toEqual(
        [
          'name',
          'description',
          'period',
          'usageLimit',
          'minAmount',
          'ids',
          'duplicate',
          'percent',
          'amount',
        ]
          .slice()
          .sort(),
      );
    }
  });

  it('needs at least one action', () => {
    expect(toBody(valid({ actions: [] }), 'UAH')).toEqual({
      ok: false,
      problems: ['noActions'],
    });
  });

  it('rejects more than 100 ids and an amount over the limit', () => {
    const ids = Array.from({ length: 101 }, () => ID_A);
    const result = toBody(
      valid({
        rules: [
          { type: 'product', productIds: ids },
          { type: 'item_total', minAmount: '999999999999' },
        ],
      }),
      'UAH',
    );
    expect(result).toEqual({
      ok: false,
      problems: ['ids', 'minAmountTooLarge'],
    });
  });

  it('accepts a decimal point in a zero-digit currency only as whole', () => {
    expect(
      toBody(
        valid({ rules: [{ type: 'item_total', minAmount: '1.5' }] }),
        'JPY',
      ),
    ).toEqual({ ok: false, problems: ['minAmount'] });
  });

  it('keeps the original ISO of an unchanged date and converts a changed one', () => {
    const shown = toDateTimeLocal(promotion.startsAt!);
    const kept = toBody(valid({ startsAt: shown }), 'UAH', {
      startsAt: promotion.startsAt,
      expiresAt: null,
    });
    expect(kept).toMatchObject({
      ok: true,
      body: { startsAt: promotion.startsAt },
    });
    const changed = toBody(valid({ startsAt: '2031-01-01T10:00' }), 'UAH', {
      startsAt: promotion.startsAt,
      expiresAt: null,
    });
    expect(changed).toMatchObject({
      ok: true,
      body: { startsAt: new Date('2031-01-01T10:00').toISOString() },
    });
  });
});

describe('fieldsOf', () => {
  it('is an empty form without a promotion', () => {
    expect(fieldsOf(undefined, 'UAH')).toEqual(emptyFields());
  });

  it('round-trips a saved promotion through the body', () => {
    const fields = fieldsOf(promotion, 'UAH');
    expect(fields.rules[0]).toEqual({
      type: 'item_total',
      minAmount: '1500.00',
    });
    expect(fields.actions).toEqual([
      { type: 'order_discount', mode: 'percent', value: '10' },
      { type: 'line_discount', mode: 'amount', value: '25.50' },
      { type: 'free_shipping' },
    ]);
    const result = toBody(fields, 'UAH', {
      startsAt: promotion.startsAt,
      expiresAt: promotion.expiresAt,
    });
    expect(result).toEqual({
      ok: true,
      body: {
        name: 'Spring',
        description: 'Text',
        active: true,
        startsAt: promotion.startsAt,
        expiresAt: null,
        usageLimit: 10,
        rules: promotion.rules,
        actions: promotion.actions,
      },
    });
  });
});

describe('editors', () => {
  it('offers only the types not present yet', () => {
    expect(missingTypes(['a', 'b', 'c'] as const, [{ type: 'b' }])).toEqual([
      'a',
      'c',
    ]);
  });

  it('creates empty items', () => {
    expect(newRule('product')).toEqual({ type: 'product', productIds: [] });
    expect(newAction('free_shipping')).toEqual({ type: 'free_shipping' });
    expect(newAction('line_discount')).toEqual({
      type: 'line_discount',
      mode: 'percent',
      value: '',
    });
  });

  it('parses a percent', () => {
    expect(parsePercent('100')).toBe(100);
    expect(parsePercent('0')).toBeNull();
    expect(parsePercent('7.5')).toBeNull();
    expect(parsePercent('')).toBeNull();
  });
});
