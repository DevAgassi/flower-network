import { type ReactNode, useCallback, useMemo } from 'react';
import { IntlProvider, useLocale } from 'use-intl';
import { type MinorUnits, formatMoney } from './money.js';
import type { Messages } from './messages.js';

export interface I18nProviderProps {
  locale: string;
  messages: Messages;
  timeZone: string;
  /** The server's "now" (ISO string or epoch ms), so SSR and browser agree. */
  now: string | number;
  children: ReactNode;
}

/**
 * A missing or broken message must not break a page. Missing keys are
 * already filled from English (`mergeMessages`) and broken ICU is caught by
 * the catalog test, so nothing is left to report at runtime.
 */
function onError(): void {}

/** `use-intl` provider with the app's locale, catalog, time zone and "now". */
export function I18nProvider({
  locale,
  messages,
  timeZone,
  now,
  children,
}: I18nProviderProps) {
  // A new Date on every render would change the provider value each time.
  const nowDate = useMemo(() => new Date(now), [now]);
  return (
    <IntlProvider
      locale={locale}
      messages={messages}
      timeZone={timeZone}
      now={nowDate}
      onError={onError}
    >
      {children}
    </IntlProvider>
  );
}

/** Money formatter bound to the current locale. */
export function useFormatMoney(): (
  amount: MinorUnits,
  currency: string,
) => string {
  const locale = useLocale();
  return useCallback(
    (amount, currency) => formatMoney(amount, currency, locale),
    [locale],
  );
}
