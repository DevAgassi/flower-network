import { describe, expect, it } from 'vitest';
import { Random } from '../random.js';
import { FLOAT_CASH, planClose } from './shifts.js';

describe('planClose', () => {
  it('collects everything above the float', () => {
    const plan = planClose(FLOAT_CASH + 25_000n, new Random(1));
    expect(plan.collection).toBe(25_000n);
    expect(plan.countedCash).toBeLessThanOrEqual(FLOAT_CASH);
  });

  it('collects nothing when the drawer holds no more than the float', () => {
    const plan = planClose(FLOAT_CASH - 2_000n, new Random(1));
    expect(plan.collection).toBe(0n);
  });

  it('counts about one shift in twenty short, with a note, never below zero', () => {
    const random = new Random(7);
    let short = 0;
    const runs = 2000;
    for (let i = 0; i < runs; i++) {
      const expected = FLOAT_CASH + BigInt(i * 10);
      const plan = planClose(expected, random);
      const left = expected - plan.collection;
      expect(plan.countedCash).toBeGreaterThanOrEqual(0n);
      if (plan.countedCash !== left) {
        short++;
        const diff = left - plan.countedCash;
        expect(diff).toBeGreaterThanOrEqual(100n);
        expect(diff).toBeLessThanOrEqual(5000n);
        expect(plan.note).toBeTruthy();
      } else {
        expect(plan.note).toBeUndefined();
      }
    }
    expect(short / runs).toBeGreaterThan(0.03);
    expect(short / runs).toBeLessThan(0.07);
  });

  it('is deterministic for a seed', () => {
    expect(planClose(150_000n, new Random(3))).toEqual(
      planClose(150_000n, new Random(3)),
    );
  });
});
