import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListingSearch } from './catalog-paths';

const A = '0190a1b2-0000-7000-8000-00000000000a';
const B = '0190a1b2-0000-7000-8000-00000000000b';
const stores = [{ id: A }, { id: B }];

let kept: Map<string, string>;

/** A new tab: the module starts without a store. */
async function newTab() {
  vi.resetModules();
  const tab = await import('./chosen-store');
  return {
    ...tab,
    linkTo: (search: ListingSearch) =>
      tab.withChosenStore({ search: {}, next: () => search }),
  };
}

beforeEach(() => {
  kept = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('chosen store', () => {
  it('goes from one visit to the next', async () => {
    (await newTab()).rememberStore(A);
    const tab = await newTab();
    expect(tab.chosenStore()).toBeUndefined();
    expect(tab.startChosenStore(stores)).toBe(true);
    expect(tab.chosenStore()).toBe(A);
    expect(tab.startChosenStore(stores)).toBe(false);
  });

  it('ignores a store that is gone', async () => {
    (await newTab()).rememberStore(A);
    const tab = await newTab();
    tab.startChosenStore([{ id: B }]);
    expect(tab.chosenStore()).toBeUndefined();
  });

  it('is forgotten with "all stores"', async () => {
    const tab = await newTab();
    tab.rememberStore(A);
    tab.rememberStore(undefined);
    expect(tab.chosenStore()).toBeUndefined();
    expect(kept.size).toBe(0);
  });

  it('is not replaced by the memory once chosen, nor by another tab', async () => {
    (await newTab()).rememberStore(A);
    const tab = await newTab();
    tab.rememberStore(undefined);
    (await newTab()).rememberStore(B);
    expect(tab.startChosenStore(stores)).toBe(false);
    expect(tab.chosenStore()).toBeUndefined();
  });

  it('tells the listeners about a change only', async () => {
    const tab = await newTab();
    const listener = vi.fn();
    const stop = tab.subscribeChosenStore(listener);
    tab.rememberStore(A);
    tab.rememberStore(A);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    tab.rememberStore(B);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('works in the tab when the storage is blocked', async () => {
    const blocked = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', {
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    });
    const tab = await newTab();
    expect(tab.startChosenStore(stores)).toBe(true);
    tab.rememberStore(A);
    expect(tab.chosenStore()).toBe(A);
  });
});

describe('withChosenStore', () => {
  it('adds the store to an address without one', async () => {
    const tab = await newTab();
    expect(tab.linkTo({ q: 'rose' })).toEqual({ q: 'rose' });
    tab.rememberStore(A);
    expect(tab.linkTo({ q: 'rose' })).toEqual({ q: 'rose', store: A });
  });

  it('leaves a store and a page of a list alone', async () => {
    const tab = await newTab();
    tab.rememberStore(A);
    expect(tab.linkTo({ store: B })).toEqual({ store: B });
    expect(tab.linkTo({ cursor: B })).toEqual({ cursor: B });
  });
});
