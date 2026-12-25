import { Injectable } from '@nestjs/common';
import { pickDefaultLocale } from '@flower/i18n';
import { AppConfigService } from '../config/app-config.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import { SettingsService } from '../settings/settings.service.js';

/** A text the software brings, by language; English is there for a network whose language has none. */
export type ReadyText<T> = { en: T } & Record<string, T>;

/** The languages content is written in: the main one of the network and the rest of LOCALES. */
export interface Languages {
  main: string;
  others: string[];
}

/** A ready text (CNT-03, CNT-05) as content: the base in the main language, or in English, and the others it has. */
export function inLanguages<T>(
  text: ReadyText<T>,
  { main, others }: Languages,
): { base: T; translations: Record<string, T> } {
  return {
    base: textIn(text, main) ?? text.en,
    translations: Object.fromEntries(
      others.flatMap((locale) => {
        const own = textIn(text, locale);
        return own === undefined ? [] : [[locale, own]];
      }),
    ),
  };
}

/** The text in the language of `locale`, if there is one (`uk-UA` is `uk`). */
function textIn<T>(text: ReadyText<T>, locale: string): T | undefined {
  const language = locale.toLowerCase().split('-')[0];
  return Object.hasOwn(text, language) ? text[language] : undefined;
}

@Injectable()
export class NetworkLanguages {
  constructor(
    private readonly locales: ContentLocales,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  async read(): Promise<Languages> {
    const { locales } = this.locales;
    const { defaultLocale } = await this.settings.read();
    const main = pickDefaultLocale(
      defaultLocale,
      locales,
      this.config.get('DEFAULT_LOCALE', { infer: true }),
    );
    return { main, others: locales.filter((locale) => locale !== main) };
  }
}
