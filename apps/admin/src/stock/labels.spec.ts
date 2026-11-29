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

  it('is plain text for sources without a screen', () => {
    expect(
      sourceHref({ type: 'write_off', id: 'w1' }, ['procurement:read']),
    ).toBeNull();
  });
});
