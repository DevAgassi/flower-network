import { describe, expect, it } from 'vitest';
import { areaOf, reachOf } from './map-area';

const kyiv = { latitude: 50.45, longitude: 30.5 };
const frankivsk = { latitude: 48.92, longitude: 24.71 };

describe('areaOf', () => {
  it('holds every point', () => {
    expect(areaOf([kyiv, frankivsk])).toEqual([
      [48.92, 24.71],
      [50.45, 30.5],
    ]);
  });

  it('is null without points', () => {
    expect(areaOf([])).toBeNull();
  });
});

describe('reachOf', () => {
  it('leaves room around the stores', () => {
    expect(reachOf([kyiv], null)).toEqual([
      [49.95, 30],
      [50.95, 31],
    ]);
  });

  it('grows to a saved point far from the stores', () => {
    const [southWest] = reachOf([kyiv], frankivsk)!;
    expect(southWest[0]).toBeCloseTo(48.42);
    expect(southWest[1]).toBeCloseTo(24.21);
  });
});
