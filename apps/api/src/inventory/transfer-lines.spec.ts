import { describe, expect, it } from 'vitest';
import type { BatchShare } from './batch-plan.js';
import { planReceive } from './transfer-lines.js';
import { assertValidLines } from './stock-plan.js';

const TO = '0190a000-0000-7000-8000-000000000002';
const V1 = '0190b000-0000-7000-8000-00000000000a';
const V2 = '0190b000-0000-7000-8000-00000000000b';
const day = (d: number) => new Date(Date.UTC(2026, 10, d));

const share = (
  batchId: string,
  qty: number,
  unitCost: bigint,
  d: number,
): BatchShare => ({ batchId, qty, unitCost, receivedAt: day(d) });

describe('planReceive', () => {
  // 20 roses of 1 Nov at 30.00, 30 of 3 Nov at 32.00 (kopecks).
  const roses = [share('b3', 30, 3200n, 3), share('b1', 20, 3000n, 1)];

  it('mirrors every share when everything arrived', () => {
    const plan = planReceive(TO, [
      { variantId: V1, qtyReceived: 50, shares: roses },
    ]);
    expect(plan.lines).toEqual([
      {
        locationId: TO,
        variantId: V1,
        type: 'transfer_in',
        qty: 20,
        batch: { unitCost: 3000n, receivedAt: day(1) },
      },
      {
        locationId: TO,
        variantId: V1,
        type: 'transfer_in',
        qty: 30,
        batch: { unitCost: 3200n, receivedAt: day(3) },
      },
    ]);
    expect(plan.losses).toEqual([{ qtyLost: 0, lossCost: 0n }]);
  });

  it('books the shortfall against the oldest shares, pinned with fromLine', () => {
    const plan = planReceive(TO, [
      { variantId: V1, qtyReceived: 47, shares: roses },
    ]);
    expect(plan.lines.map((l) => [l.type, l.qty, l.fromLine])).toEqual([
      ['transfer_in', 20, undefined],
      ['transfer_loss', -3, 0],
      ['transfer_in', 30, undefined],
    ]);
    expect(plan.losses).toEqual([{ qtyLost: 3, lossCost: 9000n }]);
  });

  it('spreads a loss over several shares', () => {
    const plan = planReceive(TO, [
      { variantId: V1, qtyReceived: 5, shares: roses },
    ]);
    expect(plan.lines.map((l) => [l.type, l.qty, l.fromLine])).toEqual([
      ['transfer_in', 20, undefined],
      ['transfer_loss', -20, 0],
      ['transfer_in', 30, undefined],
      ['transfer_loss', -25, 2],
    ]);
    expect(plan.losses).toEqual([
      { qtyLost: 45, lossCost: 20n * 3000n + 25n * 3200n },
    ]);
  });

  it('handles several lines and a line lost completely', () => {
    const plan = planReceive(TO, [
      { variantId: V1, qtyReceived: 50, shares: roses },
      { variantId: V2, qtyReceived: 0, shares: [share('t1', 4, 500n, 2)] },
    ]);
    expect(
      plan.lines.map((l) => [l.variantId, l.type, l.qty, l.fromLine]),
    ).toEqual([
      [V1, 'transfer_in', 20, undefined],
      [V1, 'transfer_in', 30, undefined],
      [V2, 'transfer_in', 4, undefined],
      [V2, 'transfer_loss', -4, 2],
    ]);
    expect(plan.losses).toEqual([
      { qtyLost: 0, lossCost: 0n },
      { qtyLost: 4, lossCost: 2000n },
    ]);
  });

  it('produces lines the ledger accepts', () => {
    const plan = planReceive(TO, [
      { variantId: V1, qtyReceived: 1, shares: roses },
    ]);
    expect(() =>
      assertValidLines({ type: 'stock_transfer', id: TO }, plan.lines),
    ).not.toThrow();
  });

  it('rejects a received quantity outside 0 … shipped as a caller bug', () => {
    for (const qtyReceived of [-1, 51, 1.5]) {
      expect(() =>
        planReceive(TO, [{ variantId: V1, qtyReceived, shares: roses }]),
      ).toThrow(/shipped pieces/);
    }
  });
});
