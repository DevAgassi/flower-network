import type { ApiQueryOptions } from '@nestjs/swagger';
import { z } from 'zod';

/** Most locales one `translations` patch may name. */
export const MAX_TRANSLATION_LOCALES = 20;

const localeKey = z.string().trim().min(1).max(35);

/**
 * The `translations` field of a `PATCH` body for the given fields and their
 * maximum lengths. Locales are checked against LOCALES by the service
 * (`400 unsupported_locale`).
 */
export function translationsPatch<F extends string>(
  fields: Record<F, number>,
  id: string,
) {
  const shape = Object.fromEntries(
    Object.entries<number>(fields).map(([field, max]) => [
      field,
      z.string().max(max).nullable().optional(),
    ]),
  ) as Record<F, z.ZodOptional<z.ZodNullable<z.ZodString>>>;
  return z
    .record(localeKey, z.strictObject(shape).nullable().meta({ id }))
    .refine(
      (patch) => Object.keys(patch).length <= MAX_TRANSLATION_LOCALES,
      `At most ${MAX_TRANSLATION_LOCALES} locales at once`,
    )
    .meta({
      description:
        'Translations by locale (one of LOCALES). An object replaces that locale (omitted or empty fields become null, so the base value shows); null or an object with every field empty deletes it; locales not named stay',
      example: { en: { name: 'Red rose' } },
    });
}

/** Stored translations of an entity by locale, as admin responses return them. */
export function translationsView<F extends string>(
  fields: readonly F[],
  id: string,
) {
  const shape = Object.fromEntries(
    fields.map((field) => [field, z.string().nullable()]),
  ) as Record<F, z.ZodNullable<z.ZodString>>;
  return z.record(z.string(), z.object(shape).meta({ id })).meta({
    description:
      'Every stored translation by locale; a null field falls back to the base value',
  });
}

/**
 * `locale` query parameter of endpoints that return content: a BCP 47 tag
 * matched against LOCALES (`uk-UA` -> `uk`); missing or unsupported = base
 * content, never an error. Not `Accept-Language`: an explicit parameter keeps
 * responses cacheable by URL.
 */
export const localeQuery = {
  locale: z.string().trim().max(35).optional().meta({
    description:
      'Language of the content; missing or unsupported returns the default content',
  }),
};

/** `@ApiQuery(localeApiQuery)` next to `localeQuery`. */
export const localeApiQuery: ApiQueryOptions = {
  name: 'locale',
  required: false,
  type: String,
  description:
    'Language of the content (BCP 47, one of LOCALES; `uk-UA` matches `uk`). Missing or unsupported returns the default content',
};

/** Operation description of every `PATCH` that accepts `translations`. */
export const TRANSLATIONS_NOTE =
  '`translations` adds, replaces or deletes translations by locale in the same transaction as the other fields; a locale not in LOCALES is `400` with `code: unsupported_locale` and changes nothing.';
