import { z } from 'zod';
import type { FoundAddress, Geocoder, GeoPoint } from './geocoder.js';

/** The customer is typing, so a late answer is of no use. */
const REQUEST_TIMEOUT_MS = 3_000;

/** Asked for more than shown: shops of one building share its address. */
const REQUESTED = 15;

/** How far from the pin an address may be: 100 m. */
const REVERSE_RADIUS_KM = 0.1;

const featureSchema = z.object({
  properties: z.object({
    type: z.string().optional(),
    name: z.string().optional(),
    housenumber: z.string().optional(),
    street: z.string().optional(),
    locality: z.string().optional(),
    city: z.string().optional(),
  }),
  geometry: z.object({
    coordinates: z.tuple([
      z.number().min(-180).max(180),
      z.number().min(-90).max(90),
    ]),
  }),
});
const answerSchema = z.object({ features: z.array(z.unknown()) });

export interface PhotonOptions {
  /** Base URL without a trailing slash. */
  url: string;
  /** Replaceable in tests. */
  fetch?: typeof fetch;
}

/**
 * Photon (https://github.com/komoot/photon): search over OpenStreetMap that
 * understands unfinished words. Names come in the local language, which is
 * what a courier needs; `lang` is not sent because only a few are supported.
 */
export class PhotonGeocoder implements Geocoder {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PhotonOptions) {
    this.url = options.url;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async search(
    text: string,
    { country, near }: { country: string; near?: GeoPoint },
  ): Promise<FoundAddress[]> {
    const query = new URLSearchParams({
      q: text,
      limit: String(REQUESTED),
      countrycode: country,
    });
    if (near) appendPoint(query, near);
    return this.request('/api/', query, text);
  }

  async reverse(point: GeoPoint): Promise<FoundAddress | null> {
    const query = new URLSearchParams({
      limit: String(REQUESTED),
      radius: String(REVERSE_RADIUS_KM),
    });
    appendPoint(query, point);
    const found = await this.request('/reverse', query);
    return found.find((a) => a.precision === 'house') ?? found[0] ?? null;
  }

  private async request(
    path: string,
    query: URLSearchParams,
    typed?: string,
  ): Promise<FoundAddress[]> {
    query.append('layer', 'house');
    query.append('layer', 'street');
    let response: Response;
    let body: unknown;
    try {
      response = await this.fetchImpl(`${this.url}${path}?${query}`, {
        headers: { 'user-agent': 'address-search/1.0' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      body = parseJson(await response.text());
    } catch (error) {
      throw new Error(`Photon is unreachable: ${failureName(error)}`);
    }
    const answer = answerSchema.safeParse(body);
    if (!response.ok || !answer.success) {
      throw new Error(`Photon answered ${response.status} without a result`);
    }
    const found = new Map<string, FoundAddress>();
    for (const feature of answer.data.features) {
      const address = toAddress(feature, typed);
      if (address && !found.has(address.address)) {
        found.set(address.address, address);
      }
    }
    return [...found.values()];
  }
}

function appendPoint(query: URLSearchParams, point: GeoPoint): void {
  query.set('lat', String(point.latitude));
  query.set('lon', String(point.longitude));
}

/** Whether the street has a word that starts like one of the typed words. */
function isTyped(street: string, typed: string): boolean {
  const words = (text: string) =>
    text.toLowerCase().match(/[\p{L}\p{N}'’ʼ]{3,}/gu) ?? [];
  const typedWords = words(typed);
  return words(street).some((word) =>
    typedWords.some((part) => word.startsWith(part)),
  );
}

/**
 * Null for a place without an address. A shop or a stop without a house still
 * tells its street: for half a word Photon finds many of those and no street.
 */
function toAddress(feature: unknown, typed?: string): FoundAddress | null {
  const parsed = featureSchema.safeParse(feature);
  if (!parsed.success) return null;
  const { properties: p, geometry } = parsed.data;
  const [longitude, latitude] = geometry.coordinates;
  const line = (...parts: Array<string | undefined>) =>
    parts.filter(Boolean).join(', ');
  if (p.housenumber) {
    // Houses of a small village have no street, only the village.
    const street = p.street ?? (p.city ? p.locality : undefined);
    const city = p.city ?? p.locality;
    if (!street && !city) return null;
    return {
      address: line(city, street, p.housenumber),
      precision: 'house',
      latitude,
      longitude,
    };
  }
  const street = p.type === 'street' ? p.name : p.street;
  if (!street) return null;
  if (p.type !== 'street' && typed && !isTyped(street, typed)) return null;
  return {
    address: line(p.city ?? p.locality, street),
    precision: 'street',
    latitude,
    longitude,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A short reason without the request: `TimeoutError`, `ECONNREFUSED` … */
function failureName(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : error.name;
}
