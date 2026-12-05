import { describe, expect, it } from 'vitest';
import { posSearchSchema, resolveStore } from './search';

const A = '0190a000-0000-7000-8000-000000000001';
const B = '0190a000-0000-7000-8000-000000000002';

describe('posSearchSchema', () => {
  it('keeps a uuid store', () => {
    expect(posSearchSchema.parse({ store: A })).toEqual({ store: A });
  });

  it('turns a malformed or unknown value into undefined', () => {
    expect(posSearchSchema.parse({ store: 'nope' }).store).toBeUndefined();
    expect(posSearchSchema.parse({ store: 5 }).store).toBeUndefined();
    expect(posSearchSchema.parse({}).store).toBeUndefined();
  });
});

describe('tab', () => {
  it('keeps the three tabs and drops an unknown one', () => {
    for (const tab of ['sale', 'pickups', 'orders']) {
      expect(posSearchSchema.parse({ tab }).tab).toBe(tab);
    }
    expect(posSearchSchema.parse({ tab: 'nope' }).tab).toBeUndefined();
  });
});

describe('resolveStore', () => {
  const stores = [{ id: A }, { id: B }];

  it('uses the store of the URL when the user may sell there', () => {
    expect(resolveStore(stores, B)).toEqual({ id: B });
  });

  it('picks nothing among several stores without a valid choice', () => {
    expect(resolveStore(stores, undefined)).toBeUndefined();
    expect(resolveStore(stores, 'foreign')).toBeUndefined();
  });

  it('picks the only store automatically, even for a foreign id', () => {
    expect(resolveStore([{ id: A }], undefined)).toEqual({ id: A });
    expect(resolveStore([{ id: A }], B)).toEqual({ id: A });
  });

  it('picks nothing without stores', () => {
    expect(resolveStore([], A)).toBeUndefined();
  });
});
