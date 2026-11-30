import type { ApiSchemas } from '@flower/api-client';
import { currencyFractionDigits, minorToDecimal } from '@flower/i18n';
import { parseCost } from '#/documents/money';

export type DeliveryZone = ApiSchemas['DeliveryZone'];

/** Mirrors the API: at most 20 zones, radius 1 m … 100 km. */
export const MAX_ZONES = 20;
const MAX_RADIUS_M = 100_000;

/** One row of the zones editor, as typed: radius in km, money as text. */
export interface ZoneForm {
  /** React key; stable while the row lives. */
  key: string;
  radiusKm: string;
  cost: string;
  minOrderTotal: string;
}

export type ZoneProblem =
  | 'radius'
  | 'radiusTaken'
  | 'costInvalid'
  | 'costTooLarge'
  | 'minInvalid'
  | 'minTooLarge';

/** What `PUT /locations/{id}/delivery-zones` takes. */
export interface ZoneInput {
  radiusM: number;
  cost: string;
  minOrderTotal: string;
}

let nextKey = 0;
const newKey = () => `zone-${++nextKey}`;

/** Meters → km text without trailing zeros: 3000 → "3", 2500 → "2.5". */
function kmText(radiusM: number): string {
  return String(radiusM / 1000);
}

export function zonesToForm(
  zones: readonly DeliveryZone[],
  currency: string,
): ZoneForm[] {
  const digits = currencyFractionDigits(currency);
  return zones.map((zone) => ({
    key: newKey(),
    radiusKm: kmText(zone.radiusM),
    cost: minorToDecimal(BigInt(zone.cost), digits),
    minOrderTotal:
      zone.minOrderTotal === '0'
        ? ''
        : minorToDecimal(BigInt(zone.minOrderTotal), digits),
  }));
}

/** A new empty row. */
export function emptyZone(): ZoneForm {
  return { key: newKey(), radiusKm: '', cost: '', minOrderTotal: '' };
}

/** Km text (comma or dot) → whole meters, or null when not a valid radius. */
export function parseRadiusKm(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(normalized)) return null;
  const meters = Math.round(Number(normalized) * 1000);
  return meters >= 1 && meters <= MAX_RADIUS_M ? meters : null;
}

/**
 * Validates the rows and builds the request, smallest radius first; or the
 * problems per row key. An empty minimum means 0.
 */
export function formToZones(
  rows: readonly ZoneForm[],
  currency: string,
):
  | { ok: true; zones: ZoneInput[] }
  | { ok: false; problems: { key: string; problem: ZoneProblem }[] } {
  const problems: { key: string; problem: ZoneProblem }[] = [];
  const zones: ZoneInput[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const radiusM = parseRadiusKm(row.radiusKm);
    if (radiusM === null) problems.push({ key: row.key, problem: 'radius' });
    else if (seen.has(radiusM)) {
      problems.push({ key: row.key, problem: 'radiusTaken' });
    } else seen.add(radiusM);

    const cost = parseCost(row.cost, currency);
    if (!cost.ok) {
      problems.push({
        key: row.key,
        problem: cost.problem === 'invalid' ? 'costInvalid' : 'costTooLarge',
      });
    }
    const min =
      row.minOrderTotal.trim() === ''
        ? ({ ok: true, amount: 0n } as const)
        : parseCost(row.minOrderTotal, currency);
    if (!min.ok) {
      problems.push({
        key: row.key,
        problem: min.problem === 'invalid' ? 'minInvalid' : 'minTooLarge',
      });
    }
    if (radiusM !== null && cost.ok && min.ok) {
      zones.push({
        radiusM,
        cost: cost.amount.toString(),
        minOrderTotal: min.amount.toString(),
      });
    }
  }
  if (problems.length) return { ok: false, problems };
  return { ok: true, zones: zones.sort((a, b) => a.radiusM - b.radiusM) };
}
