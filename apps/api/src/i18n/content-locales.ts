import { Injectable, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import {
  normalizeTranslations,
  resolveContentLocale,
  type TranslationChanges,
  type TranslationsPatch,
} from './content-translations.js';

/**
 * Content translations against the deployed LOCALES: which locale to read
 * in, and validation of `translations` patches.
 */
@Injectable()
export class ContentLocales {
  constructor(private readonly config: AppConfigService) {}

  get locales(): readonly string[] {
    return this.config.get('LOCALES', { infer: true });
  }

  /** The locale to read content in; null = base content (missing or unsupported tag). */
  resolve(tag: string | null | undefined): string | null {
    return resolveContentLocale(tag, this.locales);
  }

  /**
   * Validated changes of a `translations` patch (`400 unsupported_locale`
   * for a locale not in LOCALES); an empty map when there is no patch.
   */
  changes<F extends string>(
    patch: TranslationsPatch<F> | undefined,
    fields: readonly F[],
  ): TranslationChanges<F> {
    if (!patch) return new Map();
    return normalizeTranslations(patch, fields, this.locales);
  }
}

/** Provides `ContentLocales` to modules with translated content. */
@Module({ providers: [ContentLocales], exports: [ContentLocales] })
export class I18nModule {}
