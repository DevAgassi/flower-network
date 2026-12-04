import { describe, expect, it } from 'vitest';
import {
  actionConfig,
  createCodesRequestSchema,
  parseStoredAction,
  parseStoredRule,
  promotionInputSchema,
  ruleConfig,
} from './promotions.contract.js';

const ID = '0192f0e8-0000-7000-8000-000000000001';

const base = {
  name: 'Spring',
  active: true,
  rules: [],
  actions: [{ type: 'free_shipping' }],
};

describe('stored config', () => {
  it('turns decimal strings into bigints and back', () => {
    const rule = parseStoredRule('item_total', { minAmount: '1500' });
    expect(rule).toEqual({ type: 'item_total', minAmount: 1500n });
    expect(ruleConfig(rule as never)).toEqual({ minAmount: '1500' });
  });

  it('parses percent and fixed discounts into engine actions', () => {
    expect(parseStoredAction('order_discount', { percent: 10 })).toEqual({
      type: 'order_discount',
      discount: { percent: 10 },
    });
    expect(parseStoredAction('order_discount', { amount: '200' })).toEqual({
      type: 'order_discount',
      discount: { amount: 200n },
    });
    expect(parseStoredAction('line_discount', { amountPerUnit: '50' })).toEqual(
      { type: 'line_discount', discount: { amount: 50n } },
    );
    expect(parseStoredAction('free_shipping', {})).toEqual({
      type: 'free_shipping',
    });
  });

  it('keeps money as strings in the stored action config', () => {
    const [action] = promotionInputSchema.parse({
      ...base,
      actions: [{ type: 'line_discount', amountPerUnit: '200' }],
    }).actions;
    expect(actionConfig(action!)).toEqual({ amountPerUnit: '200' });
  });

  it('rejects a corrupt stored config', () => {
    expect(() => parseStoredRule('item_total', { minAmount: 'x' })).toThrow();
    expect(() => parseStoredAction('order_discount', {})).toThrow();
  });
});

describe('promotionInputSchema', () => {
  const fails = (body: unknown) =>
    expect(promotionInputSchema.safeParse(body).success).toBe(false);

  it('accepts a full promotion', () => {
    const parsed = promotionInputSchema.parse({
      ...base,
      rules: [
        { type: 'item_total', minAmount: '1500' },
        { type: 'product', productIds: [ID] },
      ],
      actions: [
        { type: 'order_discount', percent: 10 },
        { type: 'line_discount', amountPerUnit: '200' },
      ],
    });
    expect(parsed.rules[0]).toEqual({ type: 'item_total', minAmount: 1500n });
  });

  it('needs an action, and at most one per type', () => {
    fails({ ...base, actions: [] });
    fails({
      ...base,
      actions: [
        { type: 'order_discount', percent: 5 },
        { type: 'order_discount', percent: 6 },
      ],
    });
  });

  it('allows one rule per type', () => {
    fails({
      ...base,
      rules: [
        { type: 'product', productIds: [ID] },
        { type: 'product', productIds: [ID] },
      ],
    });
  });

  it('validates discounts', () => {
    for (const bad of [
      { type: 'order_discount' },
      { type: 'order_discount', percent: 0 },
      { type: 'order_discount', percent: 101 },
      { type: 'order_discount', percent: 1.5 },
      { type: 'order_discount', percent: 10, amount: '5' },
      { type: 'order_discount', amount: '0' },
      { type: 'line_discount', percent: 10, amountPerUnit: '5' },
    ]) {
      fails({ ...base, actions: [bad] });
    }
  });

  it('validates rules', () => {
    fails({ ...base, rules: [{ type: 'item_total', minAmount: '0' }] });
    fails({ ...base, rules: [{ type: 'product', productIds: [] }] });
    fails({
      ...base,
      rules: [
        {
          type: 'taxon',
          taxonIds: Array.from({ length: 101 }, () => ID),
        },
      ],
    });
  });

  it('needs startsAt before expiresAt', () => {
    fails({
      ...base,
      startsAt: '2026-06-02T00:00:00Z',
      expiresAt: '2026-06-01T00:00:00Z',
    });
  });
});

describe('createCodesRequestSchema', () => {
  it('normalizes a single code', () => {
    expect(createCodesRequestSchema.parse({ code: ' spring10 ' }).code).toBe(
      'SPRING10',
    );
  });

  it('refuses a malformed code', () => {
    for (const code of ['ab', '-ABC', 'AB CD', 'A'.repeat(33)]) {
      expect(createCodesRequestSchema.safeParse({ code }).success).toBe(false);
    }
  });

  it('wants either a code or a batch', () => {
    expect(createCodesRequestSchema.safeParse({}).success).toBe(false);
    expect(
      createCodesRequestSchema.safeParse({
        code: 'ABC',
        batch: { count: 2 },
      }).success,
    ).toBe(false);
    expect(
      createCodesRequestSchema.safeParse({ batch: { count: 1001 } }).success,
    ).toBe(false);
    expect(
      createCodesRequestSchema.safeParse({
        batch: { count: 5, prefix: 'VIP', usageLimit: 1 },
      }).success,
    ).toBe(true);
    expect(
      createCodesRequestSchema.safeParse({ batch: { count: 5, prefix: 'vip' } })
        .success,
    ).toBe(false);
  });
});
