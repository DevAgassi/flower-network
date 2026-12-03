import { exactLocale, formatMoney } from '@flower/i18n';
import { getServerEnv } from '#/env.server';
import { getNetworkSettings } from './network-settings';

/** Formats minor units in the locale (one of LOCALES, else the default) and the network currency. */
export async function moneyFormatter(
  locale: string,
): Promise<(amount: string) => string> {
  const env = getServerEnv();
  const tag = exactLocale(locale, env.LOCALES) ?? env.DEFAULT_LOCALE;
  const { currency } = await getNetworkSettings();
  return (amount) => formatMoney(amount, currency, tag);
}
