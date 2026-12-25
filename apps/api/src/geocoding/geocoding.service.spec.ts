import { Logger } from '@nestjs/common';
import { Registry } from '@prometheus-io/client';
import type { SettingsService } from '../settings/settings.service.js';
import type { FoundAddress, Geocoder } from './geocoder.js';
import { Geocoding, GeocodingMetrics } from './geocoding.service.js';

const POINT = { latitude: 50.45, longitude: 30.5 };
const found = (n: number): FoundAddress => ({
  ...POINT,
  address: `Street ${n}`,
  precision: 'house',
});

function create(geocoder: Geocoder | null) {
  const settings = {
    get: async () => ({ country: 'UA' }),
  } as unknown as SettingsService;
  return new Geocoding(
    geocoder,
    settings,
    new GeocodingMetrics(new Registry()),
  );
}

describe('Geocoding', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("searches in the network's country and returns at most 5", async () => {
    const search = vi.fn(async () => [1, 2, 3, 4, 5, 6].map(found));
    const geocoding = create({ search, reverse: async () => null });
    expect(await geocoding.search('text', POINT)).toHaveLength(5);
    expect(search).toHaveBeenCalledWith('text', { country: 'UA', near: POINT });
  });

  it('tells "nothing here" from "no answer"', async () => {
    const empty = create({ search: async () => [], reverse: async () => null });
    expect(await empty.search('text')).toEqual([]);
    expect(await empty.reverse(POINT)).toEqual({ address: null });

    const off = create(null);
    expect(await off.search('text')).toBeNull();
    expect(await off.reverse(POINT)).toBeNull();
  });

  it('leaves a failing service alone for 30 seconds after 3 failures', async () => {
    const search = vi.fn<Geocoder['search']>(async () => {
      throw new Error('Photon is unreachable: TimeoutError');
    });
    const geocoding = create({ search, reverse: async () => found(1) });
    for (let i = 0; i < 5; i++) expect(await geocoding.search('t')).toBeNull();
    expect(search).toHaveBeenCalledTimes(3);
    expect(await geocoding.reverse(POINT)).toBeNull();

    vi.advanceTimersByTime(30_000);
    search.mockResolvedValue([found(1)]);
    expect(await geocoding.search('t')).toEqual([found(1)]);
  });

  it('does not pause for failures with answers between them', async () => {
    let fail = true;
    const search = vi.fn(async () => {
      fail = !fail;
      if (!fail) throw new Error('x');
      return [];
    });
    const geocoding = create({ search, reverse: async () => null });
    for (let i = 0; i < 8; i++) await geocoding.search('t');
    expect(search).toHaveBeenCalledTimes(8);
  });
});
