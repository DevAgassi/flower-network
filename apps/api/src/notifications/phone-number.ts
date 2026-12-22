import {
  type CountryCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/max';

/** Domestic form of Ukrainian numbers with the old trunk prefix: `8 067 …`. */
const UA_OLD_TRUNK = /^80\d{9}$/;

/**
 * The E.164 form (`+380671234567`) of a phone number typed by a person, or
 * null when it cannot get a message: unreadable, or a landline. A number
 * without a country code belongs to `country` (network settings, ISO 3166-1
 * alpha-2).
 */
export function toMobileNumber(
  raw: string | null | undefined,
  country: string,
): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  const text =
    country === 'UA' && UA_OLD_TRUNK.test(digits) ? `+3${digits}` : raw;
  const parsed = parsePhoneNumberFromString(text, {
    defaultCountry: isSupportedCountry(country)
      ? (country as CountryCode)
      : undefined,
    // The whole string is the number, not a text that has one inside.
    extract: false,
  });
  if (!parsed?.isValid()) return null;
  const type = parsed.getType();
  // Some countries (US) do not tell mobile numbers from landlines.
  return type === 'MOBILE' || type === 'FIXED_LINE_OR_MOBILE'
    ? parsed.number
    : null;
}
