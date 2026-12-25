import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, type SQL } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import { localDate } from '../common/time-zone.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  localizedColumn,
  readTranslations,
  translationJoin,
  type Translations,
  type TranslationsPatch,
  type TranslationTable,
  writeTranslations,
} from '../i18n/content-translations.js';
import { SettingsService } from '../settings/settings.service.js';
import { badRequest, isBrokenLink } from './content-errors.js';
import {
  contentPages,
  type Holiday,
  holidays,
  holidayTranslations,
} from './content.schema.js';
import { type HolidayRule, nextHolidayDate } from './holiday-dates.js';
import { LiveArticlesService } from './live-articles.service.js';
import { readyHolidays } from './ready-holidays.js';
import { inLanguages, NetworkLanguages } from './ready-texts.js';

type TranslatedField = 'name' | 'description';
const FIELDS = ['name', 'description'] as const;

const TRANSLATIONS: TranslationTable<TranslatedField> = {
  table: holidayTranslations,
  owner: 'holidayId',
  fields: FIELDS,
};

export type HolidayView = Holiday & {
  nextDate: string;
  translations: Translations<TranslatedField>;
};

export interface HolidayInput {
  name: string;
  description: string | null;
  rule: HolidayRule;
  taxonId: string | null;
  articleId: string | null;
  shown: boolean;
}

/** A holiday as visitors see it. */
export interface UpcomingHoliday {
  id: string;
  date: string;
  name: string;
  description: string | null;
  taxonId: string | null;
  article: { slug: string; title: string } | null;
}

/**
 * The holiday calendar (CNT-05). A holiday holds a rule; its next date is
 * computed when it is read. Only those of the country of the network are read
 * and changed.
 */
@Injectable()
export class HolidaysService {
  private readonly logger = new Logger(HolidaysService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly locales: ContentLocales,
    private readonly catalog: CatalogService,
    private readonly settings: SettingsService,
    private readonly languages: NetworkLanguages,
    private readonly articles: LiveArticlesService,
  ) {}

  /** For staff: hidden ones too, the nearest first. */
  async list(): Promise<{
    country: string;
    readyMissing: number;
    items: HolidayView[];
  }> {
    const { country } = await this.settings.read();
    const items = await this.read(eq(holidays.country, country));
    const codes = new Set(items.map(({ code }) => code));
    return {
      country,
      readyMissing: readyHolidays(country).filter(
        ({ code }) => !codes.has(code),
      ).length,
      items,
    };
  }

  /** For visitors: each shown holiday once, on its nearest day. */
  async upcoming(tag?: string): Promise<UpcomingHoliday[]> {
    const { country, timeZone } = await this.settings.read();
    const locale = this.locales.resolve(tag);
    const rows = await this.db
      .select({
        id: holidays.id,
        rule: holidays.rule,
        name: localizedColumn<string>(holidayTranslations.name, holidays.name),
        description: localizedColumn<string | null>(
          holidayTranslations.description,
          holidays.description,
        ),
        taxonId: holidays.taxonId,
        articleId: holidays.articleId,
      })
      .from(holidays)
      .leftJoin(
        holidayTranslations,
        translationJoin(TRANSLATIONS, holidays.id, locale),
      )
      .where(and(eq(holidays.country, country), holidays.shown));
    const [taxons, articles] = await Promise.all([
      this.catalog.existingTaxonIds(rows.flatMap((row) => row.taxonId ?? [])),
      this.articles.titles(
        rows.flatMap((row) => row.articleId ?? []),
        locale,
      ),
    ]);
    const today = todayIn(timeZone);
    return rows
      .map(({ rule, taxonId, articleId, ...row }) => ({
        ...row,
        date: nextHolidayDate(rule, today),
        taxonId: taxonId && taxons.has(taxonId) ? taxonId : null,
        article: (articleId && articles.get(articleId)) || null,
      }))
      .sort(byDate((holiday) => holiday.date));
  }

  /** Whether visitors have anything to see. */
  async any(): Promise<boolean> {
    const { country } = await this.settings.read();
    const [row] = await this.db
      .select({ id: holidays.id })
      .from(holidays)
      .where(and(eq(holidays.country, country), holidays.shown))
      .limit(1);
    return !!row;
  }

  async create(input: HolidayInput): Promise<HolidayView> {
    const { country } = await this.settings.read();
    const id = await this.db.transaction(async (tx) => {
      await this.assertLinks(tx, input);
      const [holiday] = await tx
        .insert(holidays)
        .values({ ...input, country })
        .returning({ id: holidays.id })
        .catch(linkGone);
      return holiday.id;
    });
    this.logger.log(`Holiday ${id} created`);
    return this.one(id);
  }

  /** The fields and the translations change in one transaction. */
  async update(
    id: string,
    changes: Partial<HolidayInput> & {
      translations?: TranslationsPatch<TranslatedField>;
    },
  ): Promise<HolidayView> {
    const { translations, ...fields } = changes;
    const translated = this.locales.changes(translations, FIELDS);
    const { country } = await this.settings.read();
    await this.db.transaction(async (tx) => {
      await this.assertLinks(tx, fields);
      const [holiday] = await tx
        .update(holidays)
        .set({ ...fields, updatedAt: new Date() })
        .where(and(eq(holidays.id, id), eq(holidays.country, country)))
        .returning({ id: holidays.id })
        .catch(linkGone);
      if (!holiday) throw new NotFoundException('Holiday not found');
      await writeTranslations(tx, TRANSLATIONS, id, translated);
    });
    return this.one(id);
  }

  async remove(id: string): Promise<void> {
    const { country } = await this.settings.read();
    const rows = await this.db
      .delete(holidays)
      .where(and(eq(holidays.id, id), eq(holidays.country, country)))
      .returning({ id: holidays.id });
    if (!rows.length) throw new NotFoundException('Holiday not found');
    this.logger.log(`Holiday ${id} deleted`);
  }

  /**
   * Adds what the ready list of the country has and the calendar does not.
   * The unique code decides, so two imports at once add each entry once.
   */
  async addReady(): Promise<number> {
    const { country } = await this.settings.read();
    const languages = await this.languages.read();
    const ready = readyHolidays(country).map(({ code, rule, texts }) => ({
      code,
      rule,
      ...inLanguages(texts, languages),
    }));
    if (!ready.length) return 0;
    const added = await this.db.transaction(async (tx) => {
      const rows = await tx
        .insert(holidays)
        .values(
          ready.map(({ code, rule, base }) => ({
            country,
            code,
            rule,
            ...base,
          })),
        )
        .onConflictDoNothing({ target: [holidays.country, holidays.code] })
        .returning({ id: holidays.id, code: holidays.code });
      const translations = rows.flatMap(({ id, code }) =>
        Object.entries(
          ready.find((entry) => entry.code === code)?.translations ?? {},
        ).map(([locale, text]) => ({ holidayId: id, locale, ...text })),
      );
      if (translations.length) {
        await tx.insert(holidayTranslations).values(translations);
      }
      return rows.length;
    });
    this.logger.log(`${added} ready holidays of ${country} added`);
    return added;
  }

  private async one(id: string): Promise<HolidayView> {
    const [holiday] = await this.read(eq(holidays.id, id));
    if (!holiday) throw new NotFoundException('Holiday not found');
    return holiday;
  }

  private async read(which: SQL): Promise<HolidayView[]> {
    const [{ timeZone }, rows] = await Promise.all([
      this.settings.read(),
      this.db.select().from(holidays).where(which),
    ]);
    const [translations, taxons] = await Promise.all([
      readTranslations(
        this.db,
        TRANSLATIONS,
        rows.map(({ id }) => id),
      ),
      this.catalog.existingTaxonIds(rows.flatMap((row) => row.taxonId ?? [])),
    ]);
    const today = todayIn(timeZone);
    return rows
      .map((row) => ({
        ...row,
        taxonId: row.taxonId && taxons.has(row.taxonId) ? row.taxonId : null,
        nextDate: nextHolidayDate(row.rule, today),
        translations: translations.get(row.id) ?? {},
      }))
      .sort(byDate((holiday) => holiday.nextDate));
  }

  private async assertLinks(
    tx: Transaction,
    { taxonId, articleId }: Partial<HolidayInput>,
  ): Promise<void> {
    if (taxonId) {
      const known = await this.catalog.existingTaxonIds([taxonId], tx);
      if (!known.has(taxonId)) {
        throw badRequest('unknown_category', `Not a category: ${taxonId}`);
      }
    }
    if (articleId) {
      const [article] = await tx
        .select({ id: contentPages.id })
        .from(contentPages)
        .where(
          and(eq(contentPages.id, articleId), eq(contentPages.kind, 'article')),
        );
      if (!article) {
        throw badRequest('unknown_article', `Not an article: ${articleId}`);
      }
    }
  }
}

/** The category or the article was deleted since it was checked. */
function linkGone(error: unknown): never {
  if (isBrokenLink(error)) {
    throw badRequest('unknown_link', 'The category or the article is gone');
  }
  throw error;
}

function todayIn(timeZone: string): string {
  const { year, month, day } = localDate(timeZone, new Date());
  return [year, month, day]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
}

/** By day, then by name; the ids settle the rest, so the order is stable. */
function byDate<T extends { id: string; name: string }>(
  date: (holiday: T) => string,
) {
  return (a: T, b: T): number =>
    date(a).localeCompare(date(b)) ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id);
}
