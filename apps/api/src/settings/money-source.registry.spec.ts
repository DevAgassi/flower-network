import { MoneySourceRegistry } from './money-source.registry.js';

describe('MoneySourceRegistry', () => {
  it('is empty without sources', async () => {
    expect(await new MoneySourceRegistry().hasMoney()).toBe(false);
  });

  it('reports money when any source holds some', async () => {
    const registry = new MoneySourceRegistry();
    registry.register('a', () => Promise.resolve(false));
    expect(await registry.hasMoney()).toBe(false);
    registry.register('b', () => Promise.resolve(true));
    expect(await registry.hasMoney()).toBe(true);
  });

  it('rejects a duplicate name', () => {
    const registry = new MoneySourceRegistry();
    registry.register('a', () => Promise.resolve(false));
    expect(() =>
      registry.register('a', () => Promise.resolve(false)),
    ).toThrow();
  });
});
