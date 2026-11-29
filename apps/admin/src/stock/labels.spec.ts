import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MOVEMENT_TYPES,
  SOURCE_TYPES,
  formatSignedQty,
  sourceHref,
} from './labels';

const messages = (file: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, '../../messages', file), 'utf8'),
  ) as { stock: { movementTypes: object; sourceTypes: object } };

describe('label maps', () => {
  it.each(['en.json', 'uk.json'])('%s labels every enum value', (file) => {
    const { stock } = messages(file);
    expect(Object.keys(stock.movementTypes).sort()).toEqual(
      [...MOVEMENT_TYPES].sort(),
    );
    expect(Object.keys(stock.sourceTypes).sort()).toEqual(
      [...SOURCE_TYPES].sort(),
    );
  });
});

describe('formatSignedQty', () => {
  it('signs positive and negative quantities', () => {
    expect(formatSignedQty(5)).toBe('+5');
    expect(formatSignedQty(-3)).toBe('\u22123');
    expect(formatSignedQty(0)).toBe('0');
  });
});

describe('sourceHref', () => {
  const receipt = { type: 'goods_receipt', id: 'r1' } as const;

  it('links a goods receipt with procurement:read', () => {
    expect(sourceHref(receipt, ['procurement:read'])).toEqual({
      to: '/goods-receipts/$id',
      params: { id: 'r1' },
    });
  });

  it('is plain text without procurement:read', () => {
    expect(sourceHref(receipt, ['inventory:read'])).toBeNull();
  });

  it('links a transfer and a count with inventory:read', () => {
    expect(
      sourceHref({ type: 'stock_transfer', id: 't1' }, ['inventory:read']),
    ).toEqual({ to: '/stock-transfers/$id', params: { id: 't1' } });
    expect(
      sourceHref({ type: 'stock_count', id: 'c1' }, ['inventory:read']),
    ).toEqual({ to: '/stock-counts/$id', params: { id: 'c1' } });
  });

  it('is plain text for a transfer or count without inventory:read', () => {
    expect(
      sourceHref({ type: 'stock_transfer', id: 't1' }, ['procurement:read']),
    ).toBeNull();
    expect(sourceHref({ type: 'stock_count', id: 'c1' }, [])).toBeNull();
  });

  it('links a write-off and an assembly with inventory:read', () => {
    expect(
      sourceHref({ type: 'write_off', id: 'w1' }, ['inventory:read']),
    ).toEqual({ to: '/write-offs/$id', params: { id: 'w1' } });
    expect(
      sourceHref({ type: 'assembly', id: 'a1' }, ['inventory:read']),
    ).toEqual({ to: '/assemblies/$id', params: { id: 'a1' } });
  });

  it('is plain text for a write-off or assembly without inventory:read', () => {
    expect(
      sourceHref({ type: 'write_off', id: 'w1' }, ['procurement:read']),
    ).toBeNull();
    expect(sourceHref({ type: 'assembly', id: 'a1' }, [])).toBeNull();
  });

  it('is plain text for sources without a screen', () => {
    expect(
      sourceHref({ type: 'order', id: 'o1' }, ['inventory:read']),
    ).toBeNull();
  });
});
