import { describe, expect, it } from 'vitest';
import { Random } from '../random.js';
import { planReturn, RESTOCK_SHARE } from './returns.js';

describe('planReturn', () => {
  it('returns nothing for an order without lines', () => {
    expect(planReturn([], new Random(1))).toBeNull();
  });

  it('throws one piece of a line away when nothing can be restocked', () => {
    const lines = [
      { id: 'a', restockable: false },
      { id: 'b', restockable: false },
    ];
    for (let seed = 1; seed <= 100; seed++) {
      const planned = planReturn(lines, new Random(seed))!;
      expect(planned).toMatchObject({
        reason: 'quality',
        qty: 1,
        decision: 'write_off',
      });
      expect(['a', 'b']).toContain(planned.orderItemId);
    }
  });

  it('restocks only a restockable line, about a quarter of the time', () => {
    const lines = [
      { id: 'kit', restockable: false },
      { id: 'vase', restockable: true },
    ];
    const random = new Random(7);
    let restocked = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const planned = planReturn(lines, random)!;
      if (planned.decision === 'restock') {
        restocked++;
        expect(planned.orderItemId).toBe('vase');
        expect(planned.reason).toBe('changed_mind');
      }
    }
    expect(restocked / n).toBeGreaterThan(RESTOCK_SHARE - 0.04);
    expect(restocked / n).toBeLessThan(RESTOCK_SHARE + 0.04);
  });

  it('is repeatable for one seed', () => {
    const lines = [
      { id: 'a', restockable: true },
      { id: 'b', restockable: false },
    ];
    expect(planReturn(lines, new Random(5))).toEqual(
      planReturn(lines, new Random(5)),
    );
  });
});
