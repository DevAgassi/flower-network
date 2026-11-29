import { describe, expect, it } from 'vitest';
import {
  type AdjustmentInput,
  type AdjustmentTarget,
  calculatePrice,
  PG_BIGINT_MAX,
  type PricedLine,
} from './price-calculation.js';

const line = (key: string, unitPrice: bigint, qty = 1): PricedLine => ({
  key,
  variantId: `v-${key}`,
  qty,
  unitPrice,
});

const onLine = (lineKey: string): AdjustmentTarget => ({
  kind: 'line',
  lineKey,
});
const ORDER: AdjustmentTarget = { kind: 'order' };
const SHIPMENT: AdjustmentTarget = { kind: 'shipment' };

const promo = (target: AdjustmentTarget, amount: bigint): AdjustmentInput => ({
  source: 'promotion',
  sourceId: 'promo-1',
  label: 'Promo',
  target,
  amount,
});
const delivery = (amount: bigint): AdjustmentInput => ({
  source: 'shipping',
  sourceId: 'rate-1',
  label: 'Courier',
  target: SHIPMENT,
  amount,
});
const manual = (target: AdjustmentTarget, amount: bigint): AdjustmentInput => ({
  source: 'manual',
  sourceId: null,
  label: 'Manual',
  target,
  amount,
});

const applied = (r: ReturnType<typeof calculatePrice>) =>
  r.adjustments.map((a) => a.amount);

describe('calculatePrice', () => {
  it('returns zeros for an empty input', () => {
    expect(calculatePrice({ lines: [], adjustments: [] })).toEqual({
      lines: [],
      adjustments: [],
      itemTotal: 0n,
      shipmentTotal: 0n,
      promoTotal: 0n,
      adjustmentTotal: 0n,
      total: 0n,
    });
  });

  it('multiplies unit price by qty and sums the lines', () => {
    const r = calculatePrice({
      lines: [line('a', 125_000n, 3), line('b', 9_950n)],
      adjustments: [],
    });
    expect(r.lines.map((l) => [l.amount, l.adjustmentTotal, l.total])).toEqual([
      [375_000n, 0n, 375_000n],
      [9_950n, 0n, 9_950n],
    ]);
    expect(r.itemTotal).toBe(384_950n);
    expect(r.total).toBe(384_950n);
  });

  it('adds the delivery cost as shipmentTotal, not as an adjustment', () => {
    const r = calculatePrice({
      lines: [line('a', 80_000n)],
      adjustments: [delivery(15_000n)],
    });
    expect(r.shipmentTotal).toBe(15_000n);
    expect(r.adjustmentTotal).toBe(0n);
    expect(r.total).toBe(95_000n);
  });

  it('keeps a zero delivery cost (free zone) as a recorded adjustment', () => {
    const r = calculatePrice({
      lines: [line('a', 80_000n)],
      adjustments: [delivery(0n)],
    });
    expect(r.adjustments).toHaveLength(1);
    expect(r.shipmentTotal).toBe(0n);
    expect(r.total).toBe(80_000n);
  });

  it('applies a line discount within the line', () => {
    const r = calculatePrice({
      lines: [line('a', 10_000n, 2), line('b', 5_000n)],
      adjustments: [promo(onLine('a'), -3_000n)],
    });
    expect(r.lines[0]).toMatchObject({
      adjustmentTotal: -3_000n,
      total: 17_000n,
    });
    expect(r.lines[1]).toMatchObject({ adjustmentTotal: 0n, total: 5_000n });
    expect(r.promoTotal).toBe(-3_000n);
    expect(r.adjustmentTotal).toBe(-3_000n);
    expect(r.total).toBe(22_000n);
  });

  it('clamps a line discount to the line and reports the requested amount', () => {
    const r = calculatePrice({
      lines: [line('a', 30_000n), line('b', 20_000n)],
      adjustments: [promo(onLine('a'), -50_000n)],
    });
    expect(r.adjustments[0]).toMatchObject({
      amount: -30_000n,
      requestedAmount: -50_000n,
    });
    expect(r.lines[0]!.total).toBe(0n);
    // The excess never spills over to another line.
    expect(r.lines[1]!.total).toBe(20_000n);
    expect(r.total).toBe(20_000n);
  });

  it('never lets an order discount eat the delivery fee', () => {
    const r = calculatePrice({
      lines: [line('a', 80_000n)],
      adjustments: [delivery(15_000n), promo(ORDER, -100_000n)],
    });
    expect(applied(r)).toEqual([15_000n, -80_000n]);
    expect(r.total).toBe(15_000n);
  });

  it('limits an order discount by the lines after their own discounts', () => {
    const r = calculatePrice({
      lines: [line('a', 50_000n), line('b', 30_000n)],
      adjustments: [promo(ORDER, -70_000n), promo(onLine('a'), -20_000n)],
    });
    // Line first (−20 000 → lines worth 60 000), then the order (−60 000 of −70 000).
    expect(applied(r)).toEqual([-60_000n, -20_000n]);
    expect(r.promoTotal).toBe(-80_000n);
    expect(r.total).toBe(0n);
  });

  it('gives free delivery as a shipment discount equal to the cost', () => {
    const r = calculatePrice({
      lines: [line('a', 80_000n)],
      adjustments: [promo(SHIPMENT, -20_000n), delivery(15_000n)],
    });
    // Charges are added first, whatever their position in the input.
    expect(applied(r)).toEqual([-15_000n, 15_000n]);
    expect(r.shipmentTotal).toBe(15_000n);
    expect(r.promoTotal).toBe(-15_000n);
    expect(r.total).toBe(80_000n);
  });

  it('applies discounts of one target in input order: the earlier one wins', () => {
    const r = calculatePrice({
      lines: [line('a', 10_000n)],
      adjustments: [
        promo(onLine('a'), -7_000n),
        promo(onLine('a'), -5_000n),
        promo(onLine('a'), -1_000n),
      ],
    });
    expect(applied(r)).toEqual([-7_000n, -3_000n, 0n]);
    expect(r.lines[0]!.total).toBe(0n);
  });

  it('adds charges before discounts regardless of their order', () => {
    const lines = [line('a', 30_000n)];
    const discountFirst = calculatePrice({
      lines,
      adjustments: [promo(onLine('a'), -50_000n), manual(onLine('a'), 20_000n)],
    });
    const chargeFirst = calculatePrice({
      lines,
      adjustments: [manual(onLine('a'), 20_000n), promo(onLine('a'), -50_000n)],
    });
    expect(discountFirst.lines[0]!.total).toBe(0n);
    expect(chargeFirst.lines[0]!.total).toBe(0n);
    expect(applied(discountFirst)).toEqual([-50_000n, 20_000n]);
  });

  it('counts manual adjustments in adjustmentTotal but not in promoTotal', () => {
    const r = calculatePrice({
      lines: [line('a', 40_000n)],
      adjustments: [
        manual(ORDER, 5_000n),
        manual(onLine('a'), -2_000n),
        promo(ORDER, -1_000n),
        delivery(10_000n),
        manual(SHIPMENT, -3_000n),
      ],
    });
    expect(r.promoTotal).toBe(-1_000n);
    expect(r.adjustmentTotal).toBe(-1_000n);
    expect(r.shipmentTotal).toBe(10_000n);
    expect(r.total).toBe(49_000n);
  });

  it('keeps total = itemTotal + shipmentTotal + adjustmentTotal and nothing negative', () => {
    // Small deterministic sweep over mixed inputs.
    for (let seed = 1; seed <= 200; seed++) {
      let x = seed;
      const rnd = (n: number) => {
        x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
        return x % n;
      };
      const lines = Array.from({ length: 1 + rnd(4) }, (_, i) =>
        line(`l${i}`, BigInt(1 + rnd(50_000)), 1 + rnd(5)),
      );
      const targets: AdjustmentTarget[] = [
        ORDER,
        SHIPMENT,
        ...lines.map((l) => onLine(l.key)),
      ];
      const adjustments: AdjustmentInput[] = [];
      if (rnd(2)) adjustments.push(delivery(BigInt(rnd(30_000))));
      for (let k = rnd(6); k > 0; k--) {
        const target = targets[rnd(targets.length)]!;
        adjustments.push(
          rnd(3)
            ? promo(target, -BigInt(1 + rnd(200_000)))
            : manual(
                target,
                BigInt(rnd(2) ? 1 + rnd(9_000) : -(1 + rnd(9_000))),
              ),
        );
      }
      const r = calculatePrice({ lines, adjustments });
      expect(r.total).toBe(r.itemTotal + r.shipmentTotal + r.adjustmentTotal);
      expect(r.total >= 0n).toBe(true);
      expect(r.promoTotal <= 0n).toBe(true);
      for (const l of r.lines) expect(l.total >= 0n).toBe(true);
      for (const a of r.adjustments) {
        // Applied amount has the requested sign and is never larger.
        if (a.requestedAmount < 0n) {
          expect(a.amount <= 0n && a.amount >= a.requestedAmount).toBe(true);
        } else {
          expect(a.amount).toBe(a.requestedAmount);
        }
      }
    }
  });

  it('does not mutate the input', () => {
    const input = {
      lines: [line('a', 10_000n)],
      adjustments: [promo(onLine('a'), -20_000n)],
    };
    const copy = structuredClone(input);
    const r = calculatePrice(input);
    expect(input).toEqual(copy);
    expect(r.adjustments[0]!.target).not.toBe(input.adjustments[0]!.target);
  });

  describe('rejects impossible input', () => {
    const ok = [line('a', 10_000n)];
    it.each([
      ['an empty key', [line('', 1n)], []],
      ['a duplicate key', [line('a', 1n), line('a', 2n)], []],
      ['qty 0', [line('a', 1n, 0)], []],
      ['a fractional qty', [line('a', 1n, 1.5)], []],
      ['a zero unit price', [line('a', 0n)], []],
      ['a negative unit price', [line('a', -1n)], []],
      ['an unknown line target', ok, [promo(onLine('x'), -1n)]],
      ['a positive promotion', ok, [promo(ORDER, 1n)]],
      ['a zero promotion', ok, [promo(ORDER, 0n)]],
      ['a negative delivery cost', ok, [delivery(-1n)]],
      [
        'a delivery cost on the order',
        ok,
        [{ ...delivery(1n), target: ORDER } satisfies AdjustmentInput],
      ],
      ['a zero manual adjustment', ok, [manual(ORDER, 0n)]],
      ['an empty label', ok, [{ ...manual(ORDER, 1n), label: ' ' }]],
    ] as [string, PricedLine[], AdjustmentInput[]][])(
      '%s',
      (_name, lines, adjustments) => {
        expect(() => calculatePrice({ lines, adjustments })).toThrow(Error);
      },
    );

    it('a number instead of a bigint unit price', () => {
      const bad = { ...line('a', 1n), unitPrice: 100 as unknown as bigint };
      expect(() => calculatePrice({ lines: [bad], adjustments: [] })).toThrow(
        /bigint/,
      );
    });

    it('a sum beyond the PostgreSQL bigint limit', () => {
      expect(() =>
        calculatePrice({
          lines: [line('a', PG_BIGINT_MAX, 2)],
          adjustments: [],
        }),
      ).toThrow(/bigint limit/);
      expect(() =>
        calculatePrice({
          lines: [line('a', PG_BIGINT_MAX), line('b', 1n)],
          adjustments: [],
        }),
      ).toThrow(/bigint limit/);
      expect(() =>
        calculatePrice({
          lines: [line('a', PG_BIGINT_MAX - 10n)],
          adjustments: [delivery(PG_BIGINT_MAX)],
        }),
      ).toThrow(/bigint limit/);
    });

    it('accepts a sum exactly at the limit', () => {
      const r = calculatePrice({
        lines: [line('a', PG_BIGINT_MAX)],
        adjustments: [],
      });
      expect(r.total).toBe(PG_BIGINT_MAX);
    });
  });
});
