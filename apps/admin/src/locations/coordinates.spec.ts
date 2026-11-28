import { describe, expect, it } from 'vitest';
import { parseCoordinates } from './coordinates';

describe('parseCoordinates', () => {
  it('parses both values, accepting a decimal comma', () => {
    expect(parseCoordinates('store', '50.4501', '30,5234')).toEqual({
      ok: true,
      latitude: 50.4501,
      longitude: 30.5234,
    });
  });

  it('requires coordinates for a store', () => {
    expect(parseCoordinates('store', '', ' ')).toEqual({
      ok: false,
      problem: 'storeNeedsCoordinates',
    });
  });

  it('lets a warehouse have none', () => {
    expect(parseCoordinates('warehouse', '', '')).toEqual({
      ok: true,
      latitude: null,
      longitude: null,
    });
  });

  it('wants both or neither', () => {
    expect(parseCoordinates('warehouse', '50', '')).toEqual({
      ok: false,
      problem: 'bothOrNeither',
    });
    expect(parseCoordinates('store', '', '30')).toEqual({
      ok: false,
      problem: 'bothOrNeither',
    });
  });

  it('rejects text and out-of-range values', () => {
    expect(parseCoordinates('store', 'abc', '30').ok).toBe(false);
    expect(parseCoordinates('store', '91', '30')).toEqual({
      ok: false,
      problem: 'latitudeRange',
    });
    expect(parseCoordinates('store', '50', '-181')).toEqual({
      ok: false,
      problem: 'longitudeRange',
    });
    expect(parseCoordinates('store', '-90', '180').ok).toBe(true);
  });
});
