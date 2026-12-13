import type { NetworkSettings } from '#/server/settings.functions';

export interface SettingsFields {
  currency: string;
  country: string;
  timeZone: string;
  /** Empty string = "use the app default" (null in the API). */
  defaultLocale: string;
  /** Empty string = no rounding (null in the API); else the step in minor units. */
  cashRoundingStep: string;
}

/** Body of `PATCH /settings`: only the fields that changed. */
export interface SettingsChanges {
  currency?: string;
  country?: string;
  timeZone?: string;
  defaultLocale?: string | null;
  cashRoundingStep?: number | null;
}

export function fieldsOf(settings: NetworkSettings): SettingsFields {
  return {
    currency: settings.currency,
    country: settings.country,
    timeZone: settings.timeZone,
    defaultLocale: settings.defaultLocale ?? '',
    cashRoundingStep:
      settings.cashRoundingStep === null
        ? ''
        : String(settings.cashRoundingStep),
  };
}

/** What differs from the saved settings; empty when there is nothing to save. */
export function toChanges(
  fields: SettingsFields,
  settings: NetworkSettings,
): SettingsChanges {
  const saved = fieldsOf(settings);
  return {
    ...(fields.currency !== saved.currency && { currency: fields.currency }),
    ...(fields.country !== saved.country && { country: fields.country }),
    ...(fields.timeZone !== saved.timeZone && { timeZone: fields.timeZone }),
    ...(fields.defaultLocale !== saved.defaultLocale && {
      defaultLocale: fields.defaultLocale === '' ? null : fields.defaultLocale,
    }),
    ...(fields.cashRoundingStep !== saved.cashRoundingStep && {
      cashRoundingStep:
        fields.cashRoundingStep === '' ? null : Number(fields.cashRoundingStep),
    }),
  };
}
