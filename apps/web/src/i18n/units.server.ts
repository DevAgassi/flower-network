import { exactLocale } from '@flower/i18n';
import { getServerEnv } from '#/env.server';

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
