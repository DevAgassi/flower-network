import type { NetworkSettings } from '#/server/settings.functions';

export interface SettingsFields {
  currency: string;
  country: string;
  timeZone: string;
  /** Empty string = "use the app default" (null in the API). */
  defaultLocale: string;
  /** Empty string = no rounding (null in the API); else the step in minor units. */
  cashRoundingStep: string;
  /** Whole percent, 0–100. */
  posDiscountLimitPercent: string;
}

/** Body of `PATCH /settings`: only the fields that changed. */
export interface SettingsChanges {
  currency?: string;
  country?: string;
  timeZone?: string;
  defaultLocale?: string | null;
  cashRoundingStep?: number | null;
  posDiscountLimitPercent?: number;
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
    posDiscountLimitPercent: String(settings.posDiscountLimitPercent),
  };
}

/** Every field, changed or not: the first-run setup confirms them all. */
export function toBody(fields: SettingsFields): Required<SettingsChanges> {
  return {
    currency: fields.currency,
    country: fields.country,
    timeZone: fields.timeZone,
    defaultLocale: fields.defaultLocale === '' ? null : fields.defaultLocale,
    cashRoundingStep:
      fields.cashRoundingStep === '' ? null : Number(fields.cashRoundingStep),
    posDiscountLimitPercent: Number(fields.posDiscountLimitPercent),
  };
}

/** What differs from the saved settings; empty when there is nothing to save. */
export function toChanges(
  fields: SettingsFields,
  settings: NetworkSettings,
): SettingsChanges {
  const saved = fieldsOf(settings);
  const body = toBody(fields);
  return {
    ...(fields.currency !== saved.currency && { currency: body.currency }),
    ...(fields.country !== saved.country && { country: body.country }),
    ...(fields.timeZone !== saved.timeZone && { timeZone: body.timeZone }),
    ...(fields.defaultLocale !== saved.defaultLocale && {
      defaultLocale: body.defaultLocale,
    }),
    ...(fields.cashRoundingStep !== saved.cashRoundingStep && {
      cashRoundingStep: body.cashRoundingStep,
    }),
    ...(fields.posDiscountLimitPercent !== saved.posDiscountLimitPercent && {
      posDiscountLimitPercent: body.posDiscountLimitPercent,
    }),
  };
}
