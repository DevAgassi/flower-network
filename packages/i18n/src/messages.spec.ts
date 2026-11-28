import { describe, expect, it } from 'vitest';
import { mergeMessages } from './messages.js';

describe('mergeMessages', () => {
  const base = { a: 'A', group: { b: 'B', c: 'C' }, d: 'D' };
  it('takes the override where present and the base elsewhere', () => {
    expect(mergeMessages(base, { a: 'x', group: { c: 'y' } })).toEqual({
      a: 'x',
      group: { b: 'B', c: 'y' },
      d: 'D',
    });
  });
  it('does not mutate inputs and ignores wrong types', () => {
    const copy = structuredClone(base);
    const merged = mergeMessages(base, { a: { z: 'q' }, group: 'oops' });
    expect(base).toEqual(copy);
    expect(merged).toEqual(base);
  });
});
