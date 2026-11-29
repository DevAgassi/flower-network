import type { SelectOption } from '#/components/searchable-select';

/** Sorted by label in the UI language. */
function sorted(options: SelectOption[], locale: string): SelectOption[] {
  return options.sort((a, b) => a.label.localeCompare(b.label, locale));
}

/** ISO 4217 currencies the runtime knows, named in `locale` ("GBP — British Pound"). */
export function currencyOptions(locale: string): SelectOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'currency' });
  return sorted(
    Intl.supportedValuesOf('currency').map((code) => ({
      value: code,
      label: `${code} — ${names.of(code) ?? code}`,
    })),
    locale,
  );
}

/** ISO 3166-1 alpha-2 regions, named in `locale`. Codes are generated from AA..ZZ and kept when known. */
export function countryOptions(locale: string): SelectOption[] {
  const names = new Intl.DisplayNames([locale], {
    type: 'region',
    fallback: 'none',
  });
  const options: SelectOption[] = [];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const name = code === 'ZZ' ? undefined : names.of(code);
      if (name) options.push({ value: code, label: `${name} (${code})` });
    }
  }
  return sorted(options, locale);
}

/** IANA time zones the runtime knows. Zone names are not translated. */
export function timeZoneOptions(
  current: string,
  locale: string,
): SelectOption[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone'));
  // The runtime may list "Europe/Kiev" or "UTC" differently from the stored value.
  zones.add(current);
  return sorted(
    [...zones].map((zone) => ({
      value: zone,
      label: zone.replaceAll('_', ' '),
    })),
    locale,
  );
}

/** Deployed UI languages, named in `locale`, with "use the app default" first (value ""). */
export function languageOptions(
  locales: readonly string[],
  locale: string,
  appDefaultLabel: string,
): SelectOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'language' });
  const languages = locales.map((code) => ({
    value: code,
    label: `${names.of(code) ?? code} (${code})`,
  }));
  return [{ value: '', label: appDefaultLabel }, ...sorted(languages, locale)];
}
