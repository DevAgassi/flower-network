import { type ReactNode, createContext, useContext } from 'react';

const CurrencyContext = createContext<string | null>(null);

/** Provides the network currency (ISO 4217, from the settings) to money displays and inputs. */
export function CurrencyProvider({
  currency,
  children,
}: {
  currency: string;
  children: ReactNode;
}) {
  return (
    <CurrencyContext.Provider value={currency}>
      {children}
    </CurrencyContext.Provider>
  );
}

/** The network currency; every amount in the admin is in minor units of it. */
export function useCurrency(): string {
  const currency = useContext(CurrencyContext);
  if (currency === null) {
    throw new Error('useCurrency must be used inside CurrencyProvider');
  }
  return currency;
}
