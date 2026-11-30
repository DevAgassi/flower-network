import { BadRequestException } from '@nestjs/common';
import { exactLocale, matchLocale } from '@flower/i18n';
import {
  and,
  type AnyColumn,
  eq,
  getTableColumns,
  inArray,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../database/database.module.js';

/**
 * Translated content (PLT-16, ADR-13). Every translated entity has its own
 * `<entity>_translations` table owned by its module: composite key (owner id,
 * locale), one nullable column per translated field. The entity's own columns
 * are the default content; reading in a locale takes each field from the
 * translation when present and from the base otherwise (per-field fallback).
 * The helpers here hold no tables: modules pass their own.
 */

/** A translation's fields; null = not translated, the base value shows. */
export type TranslationValues<F extends string> = Record<F, string | null>;

/** Every stored translation of one entity, keyed by locale. */
export type Translations<F extends string> = Record<
  string,
  TranslationValues<F>
>;

/**
 * The `translations` object of a `PATCH` body: a locale key with an object
 * replaces that locale's row (omitted fields become null), `null` deletes it,
 * locales not mentioned stay as they are.
 */
export type TranslationsPatch<F extends string> = Record<
  string,
  Partial<Record<F, string | null>> | null
>;

/** Normalized patch: locale as spelled in LOCALES -> new values, or null to delete. */
export type TranslationChanges<F extends string> = Map<
  string,
  TranslationValues<F> | null
>;

/**
 * Where an entity's translations live: the table, the property of its owner
 * id column, and the translated fields (property names equal in the base and
 * the translation table).
 */
export interface TranslationTable<F extends string> {
  table: PgTable;
  owner: string;
  fields: readonly F[];
}

/** `400` with `code: unsupported_locale`: a translation for a locale not in LOCALES. */
export class UnsupportedLocaleException extends BadRequestException {
  constructor(locale: string, locales: readonly string[]) {
    super({
      statusCode: 400,
      error: 'Bad Request',
      message: `Unsupported locale "${locale}"; supported: ${locales.join(', ')}`,
      code: 'unsupported_locale',
    });
  }
}

/**
 * The locale to read content in: the supported locale matching the tag
 * (`uk-UA` -> `uk`), or null — the base content — when the tag is missing,
 * invalid or not supported. Never an error.
 */
export function resolveContentLocale(
  tag: string | null | undefined,
  locales: readonly string[],
): string | null {
  if (!tag?.trim()) return null;
  return matchLocale(tag, locales) ?? null;
}

/**
 * Validates and normalizes a `translations` patch: locales must be in
 * `locales` exactly (case-insensitive, stored as spelled there), strings are
 * trimmed, empty strings and omitted fields become null, an object whose
 * fields are all null becomes a delete.
 */
export function normalizeTranslations<F extends string>(
  patch: TranslationsPatch<F>,
  fields: readonly F[],
  locales: readonly string[],
): TranslationChanges<F> {
  const changes: TranslationChanges<F> = new Map();
  for (const [tag, given] of Object.entries(patch)) {
    const locale = exactLocale(tag, locales);
    if (!locale) throw new UnsupportedLocaleException(tag, locales);
    if (changes.has(locale)) {
      throw new BadRequestException(`Locale "${locale}" is given twice`);
    }
    if (given === null) {
      changes.set(locale, null);
      continue;
    }
    const values = {} as TranslationValues<F>;
    for (const field of fields) values[field] = given[field]?.trim() || null;
    const empty = fields.every((field) => values[field] === null);
    changes.set(locale, empty ? null : values);
  }
  return changes;
}

function columnsOf(table: PgTable): Record<string, PgColumn> {
  return getTableColumns(table) as Record<string, PgColumn>;
}

/** Applies normalized changes to one entity's translations; run it in the entity's update transaction. */
export async function writeTranslations<F extends string>(
  tx: Transaction,
  def: TranslationTable<F>,
  ownerId: string,
  changes: TranslationChanges<F>,
): Promise<void> {
  const columns = columnsOf(def.table);
  const owner = columns[def.owner];
  for (const [locale, values] of changes) {
    if (values === null) {
      await tx
        .delete(def.table)
        .where(and(eq(owner, ownerId), eq(columns.locale, locale)));
      continue;
    }
    await tx
      .insert(def.table)
      .values({ [def.owner]: ownerId, locale, ...values })
      .onConflictDoUpdate({
        target: [owner, columns.locale],
        set: { ...values, updatedAt: new Date() },
      });
  }
}

/** Stored translations of the given entities, by owner id (entities without any are absent). */
export async function readTranslations<F extends string>(
  db: Database | Transaction,
  def: TranslationTable<F>,
  ownerIds: readonly string[],
): Promise<Map<string, Translations<F>>> {
  const result = new Map<string, Translations<F>>();
  if (!ownerIds.length) return result;
  const columns = columnsOf(def.table);
  const rows = (await db
    .select()
    .from(def.table)
    .where(inArray(columns[def.owner], [...ownerIds]))
    .orderBy(columns.locale)) as Record<string, unknown>[];
  for (const row of rows) {
    const ownerId = row[def.owner] as string;
    const values = {} as TranslationValues<F>;
    for (const field of def.fields) {
      values[field] = (row[field] as string | null) ?? null;
    }
    const translations = result.get(ownerId) ?? {};
    translations[row.locale as string] = values;
    result.set(ownerId, translations);
  }
  return result;
}

/**
 * Join condition of the translation row of `ownerColumn` in `locale`, for a
 * `LEFT JOIN`; with locale null it matches nothing, so every field falls
 * back to the base.
 */
export function translationJoin(
  def: TranslationTable<string>,
  ownerColumn: AnyColumn,
  locale: string | null,
): SQL {
  if (locale === null) return sql`false`;
  const columns = columnsOf(def.table);
  return and(
    eq(columns[def.owner], ownerColumn),
    eq(columns.locale, locale),
  ) as SQL;
}

/**
 * The per-field fallback: the translated value when the joined translation
 * has one, the base value otherwise.
 */
export function localizedColumn<T extends string | null = string>(
  translation: AnyColumn,
  base: AnyColumn,
): SQL<T> {
  return sql<T>`coalesce(${translation}, ${base})`;
}
