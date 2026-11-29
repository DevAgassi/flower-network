/** Pure validators for the network settings (Intl-backed, no I/O). */

const regionNames = new Intl.DisplayNames(['en'], {
  type: 'region',
  fallback: 'none',
});

let currencies: Set<string> | undefined;

export function isCurrency(value: string): boolean {
  currencies ??= new Set(Intl.supportedValuesOf('currency'));
  return /^[A-Z]{3}$/.test(value) && currencies.has(value);
}

export function isCountry(value: string): boolean {
  if (!/^[A-Z]{2}$/.test(value)) return false;
  try {
    // CLDR knows ZZ as "Unknown Region"; with fallback none other unknown codes give undefined.
    return value !== 'ZZ' && regionNames.of(value) !== undefined;
  } catch {
    return false;
  }
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
