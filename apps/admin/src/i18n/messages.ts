import type en from '../../messages/en.json';

/** Type of the English catalog; use-intl derives message keys from it. */
export type EnglishMessages = typeof en;

// Type-safe message keys: the English catalog is the source of truth.
declare module 'use-intl' {
  interface AppConfig {
    Messages: EnglishMessages;
  }
}
