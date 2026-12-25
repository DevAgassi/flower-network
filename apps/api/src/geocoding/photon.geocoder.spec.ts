import { PhotonGeocoder } from './photon.geocoder.js';

const KYIV = { latitude: 50.45, longitude: 30.5 };

const feature = (
  properties: object,
  coordinates: unknown = [30.52, 50.44],
) => ({
  properties,
  geometry: { coordinates },
});
const house = (housenumber: string, extra: object = {}) =>
  feature({
    type: 'house',
    housenumber,
    street: 'вулиця Хрещатик',
    city: 'Київ',
    ...extra,
  });

function create(answer: () => Response) {
  const fetchMock = vi.fn<typeof fetch>(async () => answer());
  const geocoder = new PhotonGeocoder({
    url: 'https://photon.test',
    fetch: fetchMock,
  });
  const requested = () => new URL(fetchMock.mock.calls[0]![0] as string);
  return { geocoder, requested };
}
const found = (...features: unknown[]) =>
  create(() => new Response(JSON.stringify({ features })));

describe('PhotonGeocoder', () => {
  it('searches houses and streets of the country, close ones first', async () => {
    const { geocoder, requested } = found();
    await geocoder.search('Хрещатик 22', { country: 'UA', near: KYIV });
    const url = requested();
    expect(url.origin + url.pathname).toBe('https://photon.test/api/');
    expect(url.searchParams.get('q')).toBe('Хрещатик 22');
    expect(url.searchParams.get('countrycode')).toBe('UA');
    expect(url.searchParams.get('lat')).toBe('50.45');
    expect(url.searchParams.get('lon')).toBe('30.5');
    expect(url.searchParams.getAll('layer')).toEqual(['house', 'street']);
  });

  it('writes the address from the city to the house, once per address', async () => {
    const { geocoder } = found(
      house('22'),
      house('22', { name: 'A bank' }),
      feature({ type: 'street', name: 'вулиця Хрещатик', city: 'Київ' }),
    );
    expect(await geocoder.search('q', { country: 'UA' })).toEqual([
      {
        address: 'Київ, вулиця Хрещатик, 22',
        precision: 'house',
        latitude: 50.44,
        longitude: 30.52,
      },
      {
        address: 'Київ, вулиця Хрещатик',
        precision: 'street',
        latitude: 50.44,
        longitude: 30.52,
      },
    ]);
  });

  it('keeps a village house without a street', async () => {
    const { geocoder } = found(
      feature({ type: 'house', housenumber: '5', city: 'Мала Діброва' }),
      feature({ type: 'house', housenumber: '6', locality: 'Хутір' }),
    );
    const result = await geocoder.search('q', { country: 'UA' });
    expect(result.map((a) => a.address)).toEqual([
      'Мала Діброва, 5',
      'Хутір, 6',
    ]);
  });

  it('takes the street of a place without a house when it was typed', async () => {
    const stop = (street: string) =>
      feature({ type: 'house', name: 'Хрещатик', street, city: 'Київ' });
    const { geocoder } = found(stop('Пасаж'), stop('вулиця Хрещатик'));
    const result = await geocoder.search('київ хрещ', { country: 'UA' });
    expect(result).toMatchObject([
      { address: 'Київ, вулиця Хрещатик', precision: 'street' },
    ]);
  });

  it('skips places without an address and broken entries', async () => {
    const { geocoder } = found(
      feature({ type: 'house', name: 'Station', street: 's', city: 'c' }),
      feature({ type: 'house', housenumber: '1' }),
      feature({ type: 'house', housenumber: '1', city: 'c' }, [500, 0]),
      null,
      {},
    );
    expect(await geocoder.search('q', { country: 'UA' })).toEqual([]);
  });

  it('takes the closest house of a point before a closer street', async () => {
    const { geocoder, requested } = found(
      feature({ type: 'street', name: 'вулиця Хрещатик', city: 'Київ' }),
      house('17'),
      house('19'),
    );
    expect((await geocoder.reverse(KYIV))?.address).toBe(
      'Київ, вулиця Хрещатик, 17',
    );
    expect(requested().pathname).toBe('/reverse');
    expect(requested().searchParams.get('radius')).toBe('0.1');
  });

  it('answers null for a point without an address', async () => {
    expect(await found().geocoder.reverse(KYIV)).toBeNull();
  });

  it.each([
    ['a refusal', () => new Response('{"features":[]}', { status: 429 })],
    ['an answer that is not JSON', () => new Response('<html>')],
    ['an answer without a list', () => new Response('{}')],
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed for secret street');
      },
    ],
  ])('throws without the address on %s', async (_name, answer) => {
    const error = await create(answer)
      .geocoder.search('secret street', { country: 'UA' })
      .then(
        () => undefined,
        (e: unknown) => e as Error,
      );
    expect(error?.message).toMatch(/^Photon /);
    expect(error?.message).not.toContain('secret');
  });
});
