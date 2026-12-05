import { describe, expect, it } from 'vitest';
import {
  type BouquetComponent,
  addComponent,
  bouquetTotal,
  bouquetUnitPrice,
  changeComponentQty,
  clampBouquetQty,
  isDraftReady,
  removeComponent,
} from './bouquet';
import type { PosProductLike } from './ticket';

const rose: PosProductLike = {
  variantId: 'v1',
  productName: 'Rose',
  label: ['60 cm'],
  sku: 'ROSE-60',
  unitPrice: '12550',
  availableQty: 3,
};
const green: PosProductLike = {
  ...rose,
  variantId: 'v2',
  productName: 'Green',
  label: [],
  sku: 'GRN',
  unitPrice: '500',
  availableQty: 50,
};

describe('addComponent', () => {
  it('adds a component, then +1, never above the available quantity', () => {
    let components: readonly BouquetComponent[] = addComponent([], rose);
    components = addComponent(components, rose);
    components = addComponent(components, rose);
    expect(components).toHaveLength(1);
    expect(components[0]?.qty).toBe(3);
    expect(addComponent(components, rose)).toBe(components);
  });

  it('does not add a product with nothing available, nor a 51st component', () => {
    expect(addComponent([], { ...rose, availableQty: 0 })).toEqual([]);
    let components: readonly BouquetComponent[] = [];
    for (let i = 0; i < 50; i++) {
      components = addComponent(components, { ...green, variantId: `c${i}` });
    }
    expect(components).toHaveLength(50);
    expect(addComponent(components, { ...green, variantId: 'extra' })).toBe(
      components,
    );
  });
});

describe('component quantities and price', () => {
  it('keeps the pieces between 1 and the available quantity', () => {
    const components = addComponent([], rose);
    expect(changeComponentQty(components, 'v1', -1)[0]?.qty).toBe(1);
    expect(changeComponentQty(components, 'v1', 10)[0]?.qty).toBe(3);
  });

  it('prices one bouquet from the components and many from its qty, exactly', () => {
    let components = changeComponentQty(addComponent([], rose), 'v1', 2);
    components = addComponent(components, green);
    expect(bouquetUnitPrice(components)).toBe(12550n * 3n + 500n);
    expect(bouquetTotal({ qty: 4, components })).toBe(
      (12550n * 3n + 500n) * 4n,
    );
    const huge = addComponent([], {
      ...rose,
      unitPrice: '9007199254740993',
      availableQty: 2,
    });
    expect(bouquetUnitPrice(changeComponentQty(huge, 'v1', 1))).toBe(
      18014398509481986n,
    );
  });

  it('removes a component and clamps the bouquet qty', () => {
    const components = addComponent(addComponent([], rose), green);
    expect(removeComponent(components, 'v1').map((c) => c.variantId)).toEqual([
      'v2',
    ]);
    expect(clampBouquetQty(0)).toBe(1);
    expect(clampBouquetQty(500)).toBe(100);
  });
});

describe('isDraftReady', () => {
  it('needs a trimmed name and one component', () => {
    const components = addComponent([], rose);
    expect(isDraftReady({ name: 'Mix', qty: 1, components })).toBe(true);
    expect(isDraftReady({ name: '   ', qty: 1, components })).toBe(false);
    expect(isDraftReady({ name: 'Mix', qty: 1, components: [] })).toBe(false);
    expect(isDraftReady({ name: 'x'.repeat(101), qty: 1, components })).toBe(
      false,
    );
  });
});
