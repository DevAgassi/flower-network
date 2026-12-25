import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  readTranslations,
  type Translations,
  type TranslationsPatch,
  type TranslationTable,
  writeTranslations,
} from '../i18n/content-translations.js';
import { conflict, isBrokenLink, isDuplicate } from './content-errors.js';
import {
  type ContentTopic,
  type ContentTopicKind,
  contentTopics,
  contentTopicTranslations,
} from './content.schema.js';

export const TOPIC_TRANSLATIONS: TranslationTable<'name'> = {
  table: contentTopicTranslations,
  owner: 'topicId',
  fields: ['name'],
};

export type TopicView = ContentTopic & { translations: Translations<'name'> };

/**
 * Rubrics and tags of articles (CNT-04). The address of a topic is given once:
 * search engines and other sites link to its page. A wrong one is deleted and
 * made again.
 */
@Injectable()
export class ContentTopicsService {
  private readonly logger = new Logger(ContentTopicsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly locales: ContentLocales,
  ) {}

  list(kind?: ContentTopicKind): Promise<TopicView[]> {
    return this.read(kind && eq(contentTopics.kind, kind));
  }

  /** The ids among `ids` that are topics of the kind. */
  async existing(
    kind: ContentTopicKind,
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await db
      .select({ id: contentTopics.id })
      .from(contentTopics)
      .where(
        and(eq(contentTopics.kind, kind), inArray(contentTopics.id, [...ids])),
      );
    return new Set(rows.map(({ id }) => id));
  }

  async create(input: {
    kind: ContentTopicKind;
    slug: string;
    name: string;
    position: number;
  }): Promise<TopicView> {
    const [topic] = await this.db
      .insert(contentTopics)
      .values(input)
      .returning()
      .catch((error: unknown) => {
        if (isDuplicate(error)) {
          throw conflict(
            'slug_taken',
            `Another ${input.kind} has this address`,
          );
        }
        throw error;
      });
    this.logger.log(`Content ${topic.kind} ${topic.id} created`);
    return { ...topic, translations: {} };
  }

  /** The base fields and the translations change in one transaction. */
  async update(
    id: string,
    changes: {
      name?: string;
      position?: number;
      translations?: TranslationsPatch<'name'>;
    },
  ): Promise<TopicView> {
    const { translations, ...fields } = changes;
    const translated = this.locales.changes(translations, ['name']);
    await this.db.transaction(async (tx) => {
      const [topic] = await tx
        .update(contentTopics)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(contentTopics.id, id))
        .returning({ id: contentTopics.id });
      if (!topic) throw new NotFoundException('Topic not found');
      await writeTranslations(tx, TOPIC_TRANSLATIONS, id, translated);
    });
    const [topic] = await this.read(eq(contentTopics.id, id));
    if (!topic) throw new NotFoundException('Topic not found');
    return topic;
  }

  /**
   * A tag is taken off its articles. A rubric with articles stays: the foreign
   * key refuses, so an article moved into it at the same moment is safe.
   */
  async remove(id: string): Promise<void> {
    const rows = await this.db
      .delete(contentTopics)
      .where(eq(contentTopics.id, id))
      .returning({ kind: contentTopics.kind })
      .catch((error: unknown) => {
        if (isBrokenLink(error)) {
          throw conflict('rubric_in_use', 'Articles are in this rubric');
        }
        throw error;
      });
    if (!rows.length) throw new NotFoundException('Topic not found');
    this.logger.log(`Content ${rows[0].kind} ${id} deleted`);
  }

  private async read(which: SQL | undefined): Promise<TopicView[]> {
    const topics = await this.db
      .select()
      .from(contentTopics)
      .where(which)
      .orderBy(
        asc(contentTopics.kind),
        asc(contentTopics.position),
        asc(contentTopics.name),
        asc(contentTopics.id),
      );
    const translations = await readTranslations(
      this.db,
      TOPIC_TRANSLATIONS,
      topics.map(({ id }) => id),
    );
    return topics.map((topic) => ({
      ...topic,
      translations: translations.get(topic.id) ?? {},
    }));
  }
}
