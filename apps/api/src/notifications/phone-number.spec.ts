import { toDomesticMobileNumber, toMobileNumber } from './phone-number.js';

describe('toDomesticMobileNumber', () => {
  it.each(['067 123-45-67', '+380 67 123 45 67', '8 067 123 45 67'])(
    'reads %s as a mobile number of the network',
    (raw) => {
      expect(toDomesticMobileNumber(raw, 'UA')).toBe('+380671234567');
    },
  );

  it.each([
    ['a Polish mobile number', '+48 512 345 678', 'UA'],
    ['a landline', '+380 44 123 45 67', 'UA'],
    ['a text', 'call me', 'UA'],
    // Both countries share the calling code +1.
    ['a Canadian number in the US', '+1 416 555 0123', 'US'],
  ])('refuses %s', (_what, raw, country) => {
    expect(toDomesticMobileNumber(raw, country)).toBeNull();
  });
});

describe('toMobileNumber', () => {
  it.each([
    '067 123-45-67',
    '(067) 123 45 67',
    '+380 67 123 45 67',
    '380671234567',
    '00380671234567',
    '671234567',
    '8 067 123 45 67',
  ])('reads %s as a Ukrainian mobile number', (raw) => {
    expect(toMobileNumber(raw, 'UA')).toBe('+380671234567');
  });

  it('keeps the country of an international number', () => {
    expect(toMobileNumber('+48 512 345 678', 'UA')).toBe('+48512345678');
  });

  it('reads a national number in the country of the network', () => {
    expect(toMobileNumber('512 345 678', 'PL')).toBe('+48512345678');
    expect(toMobileNumber('512 345 678', 'UA')).toBeNull();
  });

  it('accepts numbers of countries that do not mark mobile ones', () => {
    expect(toMobileNumber('+1 202 555 0123', 'UA')).toBe('+12025550123');
  });

  it.each([
    ['a landline', '+380 44 123 45 67'],
    ['a short number', '12345'],
    ['no digits', '-----'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined],
  ])('returns null for %s', (_label, raw) => {
    expect(toMobileNumber(raw, 'UA')).toBeNull();
  });

  it('needs the country code when the network country is unknown', () => {
    expect(toMobileNumber('067 123 45 67', 'XX')).toBeNull();
    expect(toMobileNumber('+380671234567', 'XX')).toBe('+380671234567');
  });
});
