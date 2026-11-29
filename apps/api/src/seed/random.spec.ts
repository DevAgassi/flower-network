import { Random } from './random.js';

describe('Random', () => {
  const take = (random: Random, n: number) =>
    Array.from({ length: n }, () => random.next());

  it('gives the same sequence for the same seed', () => {
    expect(take(new Random(42), 20)).toEqual(take(new Random(42), 20));
    expect(take(new Random(42), 5)).not.toEqual(take(new Random(43), 5));
  });

  it('returns floats in [0, 1)', () => {
    for (const x of take(new Random(1), 1000)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('keeps int inside the inclusive bounds and reaches both ends', () => {
    const random = new Random(5);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) seen.add(random.int(3, 6));
    expect([...seen].sort((a, b) => a - b)).toEqual([3, 4, 5, 6]);
    expect(random.int(7, 7)).toBe(7);
    expect(() => random.int(2, 1)).toThrow(RangeError);
  });

  it('chance respects its extremes', () => {
    const random = new Random(9);
    expect(
      Array.from({ length: 100 }, () => random.chance(0)).some(Boolean),
    ).toBe(false);
    expect(
      Array.from({ length: 100 }, () => random.chance(1)).every(Boolean),
    ).toBe(true);
  });

  it('sample returns n unique items without changing the input', () => {
    const input = Array.from({ length: 30 }, (_, i) => i);
    const copy = [...input];
    const picked = new Random(3).sample(input, 10);
    expect(picked).toHaveLength(10);
    expect(new Set(picked).size).toBe(10);
    expect(input).toEqual(copy);
    expect(new Random(3).sample(input, 10)).toEqual(picked);
    expect(new Random(3).sample(input, 99)).toHaveLength(30);
    expect(new Random(3).sample([], 5)).toEqual([]);
  });

  it('shuffle keeps the items', () => {
    const input = [1, 2, 3, 4, 5, 6];
    expect(new Random(8).shuffle(input).sort((a, b) => a - b)).toEqual(input);
  });

  it('weighted never picks a zero weight and follows the weights', () => {
    const random = new Random(11);
    const counts = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 3000; i++) {
      counts[
        random.weighted(['a', 'b', 'c'] as const, (k) =>
          k === 'a' ? 1 : k === 'b' ? 3 : 0,
        )
      ]++;
    }
    expect(counts.c).toBe(0);
    expect(counts.b).toBeGreaterThan(counts.a * 2);
  });

  it('fork is deterministic, depends on the label, and does not consume the parent', () => {
    const parent = new Random(42);
    const before = new Random(42).next();
    const a = parent.fork('catalog');
    expect(parent.next()).toBe(before);
    expect(take(a, 5)).toEqual(take(new Random(42).fork('catalog'), 5));
    expect(take(new Random(42).fork('catalog'), 5)).not.toEqual(
      take(new Random(42).fork('network'), 5),
    );
  });
});
