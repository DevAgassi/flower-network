import { formatMoney } from '@flower/i18n';
import { getNetworkSettings } from './network-settings';
import { contentLocale } from './units.server';

/** Formats minor units in the locale (one of LOCALES, else the default) and the network currency. */
export async function moneyFormatter(
  locale: string,
): Promise<(amount: string) => string> {
  const tag = contentLocale(locale);
  const { currency } = await getNetworkSettings();
  return (amount) => formatMoney(amount, currency, tag);
}
