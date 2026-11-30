import { describe, expect, it } from 'vitest';
import {
  type DeliveryZone,
  emptyZone,
  formToZones,
  parseRadiusKm,
  zonesToForm,
} from './delivery-zones';

const zones: DeliveryZone[] = [
  { id: 'a', radiusM: 3000, cost: '8000', minOrderTotal: '0' },
  { id: 'b', radiusM: 7500, cost: '15000', minOrderTotal: '50000' },
];

const row = (radiusKm: string, cost: string, minOrderTotal = '') => ({
  ...emptyZone(),
  radiusKm,
  cost,
  minOrderTotal,
});

describe('zonesToForm', () => {
  it('shows km and major units; a zero minimum is empty', () => {
    const rows = zonesToForm(zones, 'UAH');
    expect(rows.map(({ key: _key, ...rest }) => rest)).toEqual([
      { radiusKm: '3', cost: '80.00', minOrderTotal: '' },
      { radiusKm: '7.5', cost: '150.00', minOrderTotal: '500.00' },
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
  });
});

describe('parseRadiusKm', () => {
  it('reads km with a dot or a comma into meters', () => {
    expect(parseRadiusKm('3')).toBe(3000);
    expect(parseRadiusKm(' 2,5 ')).toBe(2500);
    expect(parseRadiusKm('0.001')).toBe(1);
    expect(parseRadiusKm('100')).toBe(100_000);
  });

  it('refuses what the API would', () => {
    for (const text of ['', '0', '0.0004', '100.001', '-1', 'abc', '1.2345']) {
      expect(parseRadiusKm(text)).toBeNull();
    }
  });
});

describe('formToZones', () => {
  it('builds the request, smallest radius first, empty minimum as 0', () => {
    expect(
      formToZones([row('7', '150', '500'), row('3', '80')], 'UAH'),
    ).toEqual({
      ok: true,
      zones: [
        { radiusM: 3000, cost: '8000', minOrderTotal: '0' },
        { radiusM: 7000, cost: '15000', minOrderTotal: '50000' },
      ],
    });
  });

  it('accepts no rows: the store stops delivering', () => {
    expect(formToZones([], 'UAH')).toEqual({ ok: true, zones: [] });
  });

  it('marks every problem by row', () => {
    const rows = [
      row('3', '80'),
      row('3', 'x'),
      row('', '99999999999'),
      row('5', '10', 'y'),
    ];
    const result = formToZones(rows, 'UAH');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([
      { key: rows[1]!.key, problem: 'radiusTaken' },
      { key: rows[1]!.key, problem: 'costInvalid' },
      { key: rows[2]!.key, problem: 'radius' },
      { key: rows[2]!.key, problem: 'costTooLarge' },
      { key: rows[3]!.key, problem: 'minInvalid' },
    ]);
  });
});
