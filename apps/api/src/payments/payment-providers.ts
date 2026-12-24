import { Inject, Injectable } from '@nestjs/common';
import type { AppConfigService } from '../config/app-config.module.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { LiqPayProvider } from './liqpay-payment.provider.js';
import { MonobankProvider } from './monobank-payment.provider.js';
import {
  PAYMENT_PROVIDER_LIST,
  type PaymentProvider,
} from './payment-provider.js';
import { WayForPayProvider } from './wayforpay-payment.provider.js';

/**
 * Builds the providers named by `PAYMENT_PROVIDERS`, in config order. The
 * config schema guarantees the keys, token and URLs of the listed providers.
 */
export function createPaymentProviders(
  config: AppConfigService,
): PaymentProvider[] {
  return config.get('PAYMENT_PROVIDERS', { infer: true }).map((name) => {
    switch (name) {
      case 'fake':
        return new FakePaymentProvider();
      case 'liqpay':
        return new LiqPayProvider({
          publicKey: config.get('LIQPAY_PUBLIC_KEY', { infer: true })!,
          privateKey: config.get('LIQPAY_PRIVATE_KEY', { infer: true })!,
          sandbox: config.get('LIQPAY_SANDBOX', { infer: true }),
          apiPublicUrl: config.get('API_PUBLIC_URL', { infer: true }),
        });
      case 'monobank':
        return new MonobankProvider({
          token: config.get('MONOBANK_TOKEN', { infer: true })!,
          apiUrl: config.get('MONOBANK_API_URL', { infer: true }),
          sandbox: config.get('MONOBANK_SANDBOX', { infer: true }),
          apiPublicUrl: config.get('API_PUBLIC_URL', { infer: true }),
        });
      case 'wayforpay':
        return new WayForPayProvider({
          merchantAccount: config.get('WAYFORPAY_MERCHANT_ACCOUNT', {
            infer: true,
          })!,
          secretKey: config.get('WAYFORPAY_SECRET_KEY', { infer: true })!,
          merchantDomain: new URL(config.get('STOREFRONT_URL', { infer: true }))
            .hostname,
          apiUrl: config.get('WAYFORPAY_API_URL', { infer: true }),
          payUrl: config.get('WAYFORPAY_PAY_URL', { infer: true }),
          apiPublicUrl: config.get('API_PUBLIC_URL', { infer: true }),
        });
    }
  });
}

/**
 * The enabled payment providers by name (ADR-4). The first in
 * `PAYMENT_PROVIDERS` is the default. A provider that does not accept the
 * network currency is not offered, but stays reachable by name so its
 * webhooks and open attempts are still handled.
 */
@Injectable()
export class PaymentProviders {
  constructor(
    @Inject(PAYMENT_PROVIDER_LIST) private readonly list: PaymentProvider[],
  ) {}

  /** Every enabled provider, in config order. */
  enabled(): readonly PaymentProvider[] {
    return this.list;
  }

  get(name: string): PaymentProvider | undefined {
    return this.list.find((p) => p.name === name);
  }

  /** Enabled providers that accept `currency`, in config order. */
  available(currency: string): PaymentProvider[] {
    return this.list.filter(
      (p) => p.currencies.includes('*') || p.currencies.includes(currency),
    );
  }

  /** The first available provider, or undefined when there is none. */
  default(currency: string): PaymentProvider | undefined {
    return this.available(currency)[0];
  }
}
