import { type Messages, mergeMessages } from '@flower/i18n';
import en from '../../messages/en.json';

// Server only. Lazy chunk per locale; English is imported statically above, so it is left out.
const catalogs = import.meta.glob<{ default: Messages }>([
  '../../messages/*.json',
  '!../../messages/en.json',
]);

function loaderFor(locale: string) {
  return catalogs[`../../messages/${locale}.json`];
}

/** True when `messages/<locale>.json` exists. */
export function hasCatalog(locale: string): boolean {
  return locale === 'en' || loaderFor(locale) !== undefined;
}

/** Messages of a locale over the English ones: a missing key shows English. */
export async function loadMessages(locale: string): Promise<Messages> {
  if (locale === 'en') return en;
  const load = loaderFor(locale);
  if (!load) return en;
  return mergeMessages(en, (await load()).default);
}
