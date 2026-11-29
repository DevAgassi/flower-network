/**
 * Locale handling: parsing the configured list, matching a candidate against
 * it, reading `Accept-Language` and resolving the locale of a request.
 * Pure functions with no dependencies, so the API can import them too.
 */

/** Upper bound for parsed `Accept-Language` entries; the header is untrusted. */
const MAX_ACCEPT_LANGUAGE_ENTRIES = 20;

function canonicalize(tag: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

function baseLanguage(tag: string): string {
  return tag.split('-')[0] ?? tag;
}

/**
 * Parses a comma-separated list of BCP 47 tags (`en, uk`) into canonical
 * tags, without duplicates. Throws on an invalid tag or an empty list.
 */
export function parseLocaleList(csv: string): string[] {
  const result: string[] = [];
  for (const raw of csv.split(',')) {
    const tag = raw.trim();
    if (!tag) continue;
    const canonical = canonicalize(tag);
    if (!canonical) {
      throw new RangeError(`Invalid locale tag "${tag}" in the locale list`);
    }
    if (!result.includes(canonical)) result.push(canonical);
  }
  if (result.length === 0) {
    throw new RangeError('The locale list must contain at least one locale');
  }
  return result;
}

/**
 * The supported locale equal to the tag (case-insensitive, no base-language
 * matching), as written in `locales`; `undefined` for an invalid or
 * unsupported tag. For values a user picks explicitly.
 */
export function exactLocale(
  tag: string,
  locales: readonly string[],
): string | undefined {
  const canonical = canonicalize(tag.trim());
  if (!canonical) return undefined;
  return locales.find((locale) => canonicalize(locale) === canonical);
}

/**
 * Finds the supported locale for a candidate tag and returns it as written
 * in `locales`. Order: exact match, the candidate's base language
 * (`uk-UA` -> `uk`), a supported tag with the same base language
 * (`en` -> `en-GB`). An invalid candidate gives `undefined`.
 */
export function matchLocale(
  candidate: string,
  locales: readonly string[],
): string | undefined {
  const tag = canonicalize(candidate.trim());
  if (!tag) return undefined;
  const supported = locales.map((locale) => ({
    locale,
    canonical: canonicalize(locale),
  }));
  const exact = supported.find((s) => s.canonical === tag);
  if (exact) return exact.locale;
  const base = baseLanguage(tag);
  const byBase = supported.find((s) => s.canonical === base);
  if (byBase) return byBase.locale;
  return supported.find(
    (s) => s.canonical && baseLanguage(s.canonical) === base,
  )?.locale;
}

/**
 * Tags of an `Accept-Language` header, best first (stable for equal q).
 * Skips `*`, `q=0`, malformed weights and invalid tags.
 */
export function parseAcceptLanguage(
  header: string | null | undefined,
): string[] {
  if (!header) return [];
  const entries: { tag: string; q: number; index: number }[] = [];
  // Only the first entries can matter; slicing keeps the work linear.
  const parts = header.split(',', MAX_ACCEPT_LANGUAGE_ENTRIES * 2);
  for (const part of parts) {
    if (entries.length >= MAX_ACCEPT_LANGUAGE_ENTRIES) break;
    const [rawTag = '', ...params] = part.split(';');
    const tag = rawTag.trim();
    if (!tag || tag === '*') continue;
    let q = 1;
    let valid = true;
    for (const param of params) {
      const [key, value] = param.split('=');
      if (key?.trim().toLowerCase() !== 'q') continue;
      const text = value?.trim() ?? '';
      if (!/^(0(\.\d{0,3})?|1(\.0{0,3})?)$/.test(text)) valid = false;
      else q = Number(text);
    }
    if (!valid || q === 0) continue;
    const canonical = canonicalize(tag);
    if (!canonical) continue;
    entries.push({ tag: canonical, q, index: entries.length });
  }
  return entries
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((entry) => entry.tag);
}

export interface ResolveLocaleInput {
  /** Explicit choices in priority order (user setting, cookie, ...). */
  candidates: readonly (string | null | undefined)[];
  acceptLanguage?: string | null;
}

export interface LocaleConfig {
  locales: readonly string[];
  defaultLocale: string;
}

/**
 * The locale of a request: the first candidate that is supported, else the
 * best supported `Accept-Language` tag, else the default.
 */
export function resolveLocale(
  input: ResolveLocaleInput,
  config: LocaleConfig,
): string {
  for (const candidate of input.candidates) {
    if (!candidate) continue;
    const match = matchLocale(candidate, config.locales);
    if (match) return match;
  }
  for (const tag of parseAcceptLanguage(input.acceptLanguage)) {
    const match = matchLocale(tag, config.locales);
    if (match) return match;
  }
  return config.defaultLocale;
}

/**
 * The network default language when this app deploys it (exact match against
 * its LOCALES), else the app's own `DEFAULT_LOCALE`.
 */
export function pickDefaultLocale(
  networkDefault: string | null,
  locales: readonly string[],
  fallback: string,
): string {
  return (
    (networkDefault ? exactLocale(networkDefault, locales) : undefined) ??
    fallback
  );
}
