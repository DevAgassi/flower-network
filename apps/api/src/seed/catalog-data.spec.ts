import { buildCatalog, scaleQty } from './catalog-data.js';
import type { ProfileName } from './profiles.js';
import { Random } from './random.js';

/** [products min, products max, variants min, variants max] per profile. */
const SIZES: Record<ProfileName, [number, number, number, number]> = {
  tiny: [14, 18, 36, 46],
  demo: [80, 100, 300, 400],
  volume: [550, 650, 2600, 3400],
};

describe('buildCatalog', () => {
  for (const name of ['tiny', 'demo', 'volume'] as const) {
    describe(name, () => {
      const products = buildCatalog(name, new Random(42).fork('catalog'));
      const variants = products.flatMap((p) => p.variants);
      const [pMin, pMax, vMin, vMax] = SIZES[name];

      it('has the profile size', () => {
        expect(products.length).toBeGreaterThanOrEqual(pMin);
        expect(products.length).toBeLessThanOrEqual(pMax);
        expect(variants.length).toBeGreaterThanOrEqual(vMin);
        expect(variants.length).toBeLessThanOrEqual(vMax);
      });

      it('has unique slugs and SKUs, valid for the contract', () => {
        const slugs = new Set(products.map((p) => p.slug));
        expect(slugs.size).toBe(products.length);
        const skus = [
          ...products.map((p) => p.sku),
          ...products
            .filter((p) => p.optionKeys.length)
            .flatMap((p) => p.variants.map((v) => v.sku)),
        ];
        expect(new Set(skus).size).toBe(skus.length);
        for (const slug of slugs)
          expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
        for (const sku of skus) expect(sku).toMatch(/^[A-Z0-9][A-Z0-9._-]*$/);
      });

      it('has kits of both types made of non-kit, active components', () => {
        const kits = products.filter((p) => p.bouquet);
        expect(kits.length).toBeGreaterThan(0);
        const sellable = new Map(
          products
            .filter((p) => !p.bouquet && p.status === 'active')
            .flatMap((p) => p.variants.map((v) => [v.sku, v] as const)),
        );
        for (const kit of kits) {
          const n = kit.bouquet?.components.length ?? 0;
          expect(n).toBeGreaterThanOrEqual(2);
          expect(n).toBeLessThanOrEqual(8);
          for (const c of kit.bouquet?.components ?? []) {
            expect(sellable.has(c.sku)).toBe(true);
          }
        }
      });

      it('prices variants in whole units above cost; kits above their components', () => {
        const byOwn = new Map(variants.map((v) => [v.sku, v]));
        for (const product of products.filter((p) => !p.bouquet)) {
          for (const v of product.variants) {
            if (v.price === null) continue;
            expect(v.price % 100n).toBe(0n);
            expect(v.price).toBeGreaterThan((v.baseCost * 115n) / 100n);
          }
        }
        for (const kit of products.filter((p) => p.bouquet)) {
          for (const v of kit.variants) {
            if (v.price === null) continue;
            expect(v.price % 100n).toBe(0n);
            const size = v.options.size as 's' | 'm' | 'l';
            const sum = (kit.bouquet?.components ?? []).reduce(
              (total, c) =>
                total +
                (byOwn.get(c.sku)?.baseCost ?? 0n) *
                  BigInt(scaleQty(c.qty, size)),
              0n,
            );
            expect(v.price).toBeGreaterThan(sum);
          }
        }
      });

      it('leaves a few variants unpriced', () => {
        const unpriced = variants.filter((v) => v.price === null).length;
        expect(unpriced / variants.length).toBeLessThan(0.1);
        if (name !== 'tiny') expect(unpriced).toBeGreaterThan(0);
      });
    });
  }

  it('is deterministic', () => {
    expect(buildCatalog('demo', new Random(1))).toEqual(
      buildCatalog('demo', new Random(1)),
    );
  });
});

describe('scaleQty', () => {
  it('scales S, M and L and keeps at least one piece', () => {
    expect(scaleQty(10, 's')).toBe(6);
    expect(scaleQty(10, 'm')).toBe(10);
    expect(scaleQty(10, 'l')).toBe(16);
    expect(scaleQty(1, 's')).toBe(1);
  });
});
