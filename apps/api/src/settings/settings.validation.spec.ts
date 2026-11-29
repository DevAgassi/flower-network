import { isCountry, isCurrency, isTimeZone } from './settings.validation.js';
import { updateSettingsRequestSchema } from './settings.contract.js';

describe('settings validation', () => {
  it('accepts known upper-case currencies only', () => {
    expect(isCurrency('UAH')).toBe(true);
    expect(isCurrency('GBP')).toBe(true);
    expect(isCurrency('uah')).toBe(false);
    expect(isCurrency('XXXX')).toBe(false);
    expect(isCurrency('ZZZ')).toBe(false);
  });

  it('accepts known upper-case countries only', () => {
    expect(isCountry('UA')).toBe(true);
    expect(isCountry('GB')).toBe(true);
    expect(isCountry('ua')).toBe(false);
    expect(isCountry('ZZ')).toBe(false);
    expect(isCountry('UKR')).toBe(false);
  });

  it('accepts IANA time zones only', () => {
    expect(isTimeZone('Europe/Kyiv')).toBe(true);
    expect(isTimeZone('Europe/London')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });

  it('parses a partial body and rejects an empty or invalid one', () => {
    const parse = (v: unknown) => updateSettingsRequestSchema.safeParse(v);
    expect(parse({ currency: 'GBP' }).success).toBe(true);
    expect(parse({ defaultLocale: null }).success).toBe(true);
    expect(parse({}).success).toBe(false);
    expect(parse({ currency: 'gbp' }).success).toBe(false);
    expect(parse({ country: 'ZZ' }).success).toBe(false);
    expect(parse({ timeZone: 'Nope' }).success).toBe(false);
  });
});
