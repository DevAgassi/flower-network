import { describe, expect, it } from 'vitest';
import {
  findShortages,
  planReservation,
  type ReservationRecipe,
} from './reservation-plan.js';

const L = '00000000-0000-7000-8000-000000000001';
const rose = '00000000-0000-7000-8000-0000000000a1';
const tulip = '00000000-0000-7000-8000-0000000000a2';
const kit = '00000000-0000-7000-8000-0000000000b1';

const recipes = new Map<string, ReservationRecipe>([
  [rose, { kitType: 'none', components: [] }],
  [tulip, { kitType: 'stocked', components: [] }],
  [
    kit,
    {
      kitType: 'made_to_order',
      components: [
        { variantId: rose, qty: 5 },
        { variantId: tulip, qty: 3 },
      ],
    },
  ],
]);

describe('planReservation', () => {
  it('reserves plain and stocked variants themselves', () => {
    const { reservations, demand } = planReservation(
      L,
      [
        { lineId: 'l1', variantId: rose, qty: 2 },
        { lineId: 'l2', variantId: tulip, qty: 1 },
      ],
      recipes,
    );
    expect(reservations).toEqual([
      { lineId: 'l1', variantId: rose, qty: 2 },
      { lineId: 'l2', variantId: tulip, qty: 1 },
    ]);
    expect(demand.size).toBe(2);
  });

  it('expands a made-to-order kit and aggregates the demand per key', () => {
    const { reservations, demand } = planReservation(
      L,
      [
        { lineId: 'l1', variantId: kit, qty: 2 },
        { lineId: 'l2', variantId: rose, qty: 1 },
      ],
      recipes,
    );
    expect(reservations).toEqual([
      { lineId: 'l1', variantId: rose, qty: 10 },
      { lineId: 'l1', variantId: tulip, qty: 6 },
      { lineId: 'l2', variantId: rose, qty: 1 },
    ]);
    expect(demand.get(`${L}/${rose}`)?.requested).toBe(11);
    expect(demand.get(`${L}/${tulip}`)?.requested).toBe(6);
  });

  it('expands explicit bouquet components without a recipe lookup', () => {
    const { reservations, demand } = planReservation(
      L,
      [
        {
          lineId: 'b1',
          qty: 3,
          components: [
            { variantId: rose, qty: 7 },
            { variantId: tulip, qty: 2 },
          ],
        },
        { lineId: 'l2', variantId: rose, qty: 1 },
      ],
      recipes,
    );
    expect(reservations).toEqual([
      { lineId: 'b1', variantId: rose, qty: 21 },
      { lineId: 'b1', variantId: tulip, qty: 6 },
      { lineId: 'l2', variantId: rose, qty: 1 },
    ]);
    expect(demand.get(`${L}/${rose}`)?.requested).toBe(22);
    expect(demand.get(`${L}/${tulip}`)?.requested).toBe(6);
  });

  it('throws for a bouquet line without components', () => {
    expect(() =>
      planReservation(L, [{ lineId: 'b', qty: 1, components: [] }], recipes),
    ).toThrow();
  });

  it('throws for a variant without a recipe and a kit without components', () => {
    expect(() =>
      planReservation(L, [{ lineId: 'l', variantId: 'x', qty: 1 }], recipes),
    ).toThrow();
    const empty = new Map<string, ReservationRecipe>([
      [kit, { kitType: 'made_to_order', components: [] }],
    ]);
    expect(() =>
      planReservation(L, [{ lineId: 'l', variantId: kit, qty: 1 }], empty),
    ).toThrow();
  });
});

describe('findShortages', () => {
  const { demand } = planReservation(
    L,
    [{ lineId: 'l1', variantId: rose, qty: 3 }],
    recipes,
  );

  it('is empty when physical minus reserved covers the demand', () => {
    expect(
      findShortages(demand, [
        { locationId: L, variantId: rose, physicalQty: 5, reservedQty: 2 },
      ]),
    ).toEqual([]);
  });

  it('reports what is left, never below 0', () => {
    expect(
      findShortages(demand, [
        { locationId: L, variantId: rose, physicalQty: 5, reservedQty: 3 },
      ]),
    ).toEqual([{ locationId: L, variantId: rose, available: 2, requested: 3 }]);
    expect(
      findShortages(demand, [
        { locationId: L, variantId: rose, physicalQty: 1, reservedQty: 4 },
      ])[0]?.available,
    ).toBe(0);
    expect(findShortages(demand, [])[0]?.available).toBe(0);
  });
});
