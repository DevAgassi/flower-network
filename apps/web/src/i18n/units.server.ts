import { exactLocale } from '@flower/i18n';
import { getServerEnv } from '#/env.server';
import { getNetworkSettings } from './network-settings';

/** `locale` as one of LOCALES, else the default: what `Intl` formats in. */
export function contentLocale(locale: string): string {
  const env = getServerEnv();
  return exactLocale(locale, env.LOCALES) ?? env.DEFAULT_LOCALE;
}

/** Writes meters as kilometers in the locale: `12.3 km`. */
export function kilometersFormatter(
  locale: string,
): (meters: number) => string {
  const km = new Intl.NumberFormat(contentLocale(locale), {
    style: 'unit',
    unit: 'kilometer',
    maximumFractionDigits: 1,
  });
  return (meters) => km.format(meters / 1000);
}

/** Writes the day of a moment, in the time zone of the network: `8 March 2027`. */
export async function dayFormatter(
  locale: string,
): Promise<(at: string) => string> {
  const { timeZone } = await getNetworkSettings();
  const day = new Intl.DateTimeFormat(contentLocale(locale), {
    dateStyle: 'long',
    timeZone,
  });
  return (at) => day.format(new Date(at));
}
