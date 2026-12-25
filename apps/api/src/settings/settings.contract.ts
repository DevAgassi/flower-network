import { z } from 'zod';
import { isCountry, isCurrency, isTimeZone } from './settings.validation.js';

export const settingsSchema = z
  .object({
    currency: z.string().meta({
      description: 'ISO 4217 code of the network currency',
      example: 'GBP',
    }),
    country: z
      .string()
      .meta({ description: 'ISO 3166-1 alpha-2 code', example: 'GB' }),
    timeZone: z.string().meta({
      description:
        'IANA time zone of the network: opening hours, dates, day boundaries',
      example: 'Europe/London',
    }),
    defaultLocale: z.string().nullable().meta({
      description:
        'Default UI language; null means the DEFAULT_LOCALE of each app',
    }),
    cashRoundingStep: z.number().int().nullable().meta({
      description:
        'Cash rounding step in minor units (50 = 50 kopecks); null means cash is not rounded. Applies from the next cash shift',
      example: 50,
    }),
    posDiscountLimitPercent: z.number().int().min(0).max(100).meta({
      description:
        'The largest share of a counter ticket, whole percent, that staff without `pos:discount_any` may take off alone (POS-06)',
      example: 10,
    }),
    configuredAt: z.iso.datetime().nullable().meta({
      description: 'First confirmation of the settings; null until then',
    }),
    currencyLocked: z.boolean().meta({
      description:
        'True once any money is recorded: the currency can no longer change',
    }),
  })
  .meta({ id: 'Settings' });

export type SettingsDto = z.infer<typeof settingsSchema>;

export const updateSettingsRequestSchema = z
  .object({
    currency: z
      .string()
      .refine(isCurrency, 'Upper-case ISO 4217 currency code, e.g. GBP')
      .meta({ example: 'GBP' }),
    country: z
      .string()
      .refine(isCountry, 'Upper-case ISO 3166-1 alpha-2 country code')
      .meta({ example: 'GB' }),
    timeZone: z
      .string()
      .refine(isTimeZone, 'IANA time zone, e.g. Europe/London')
      .meta({ example: 'Europe/London' }),
    defaultLocale: z.string().min(1).nullable().meta({
      description:
        'One of the API locales (checked on save), or null for the app default',
    }),
    cashRoundingStep: z.number().int().nullable().meta({
      description:
        'Cash rounding step in minor units, a divisor of one major unit above 1 (checked against the currency on save); null turns rounding off. Applies from the next cash shift',
      example: 50,
    }),
    posDiscountLimitPercent: z.number().int().min(0).max(100).meta({
      description:
        'The largest share of a counter ticket, whole percent, that staff without `pos:discount_any` may take off alone; 0 sends every discount to a manager. Applies from the next sale',
      example: 10,
    }),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateSettingsRequest' });

export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;
