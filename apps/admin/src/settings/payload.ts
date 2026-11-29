import type { NetworkSettings } from '#/server/settings.functions';

export interface SettingsFields {
  currency: string;
  country: string;
  timeZone: string;
  /** Empty string = "use the app default" (null in the API). */
  defaultLocale: string;
}

/** Body of `PATCH /settings`: only the fields that changed. */
export interface SettingsChanges {
  currency?: string;
  country?: string;
  timeZone?: string;
  defaultLocale?: string | null;
}

export function fieldsOf(settings: NetworkSettings): SettingsFields {
  return {
    currency: settings.currency,
    country: settings.country,
    timeZone: settings.timeZone,
    defaultLocale: settings.defaultLocale ?? '',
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
  };
}
