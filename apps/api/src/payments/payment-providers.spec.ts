import { FakePaymentProvider } from './fake-payment.provider.js';
import { LiqPayProvider } from './liqpay-payment.provider.js';
import { InvalidWebhookError } from './payment-provider.js';
import {
  createPaymentProviders,
  PaymentProviders,
} from './payment-providers.js';

const liqpay = new LiqPayProvider({
  publicKey: 'a',
  privateKey: 'b',
  sandbox: false,
  apiPublicUrl: 'https://api.example.com',
});
const fake = new FakePaymentProvider();

describe('PaymentProviders', () => {
  it('finds providers by name', () => {
    const registry = new PaymentProviders([liqpay, fake]);
    expect(registry.get('fake')).toBe(fake);
    expect(registry.get('liqpay')).toBe(liqpay);
    expect(registry.get('nope')).toBeUndefined();
    expect(registry.enabled()).toEqual([liqpay, fake]);
  });

  it('offers the providers that accept the currency, in config order', () => {
    const registry = new PaymentProviders([liqpay, fake]);
    expect(registry.available('UAH').map((p) => p.name)).toEqual([
      'liqpay',
      'fake',
    ]);
    expect(registry.available('PLN').map((p) => p.name)).toEqual(['fake']);
    expect(registry.default('UAH')).toBe(liqpay);
    expect(registry.default('PLN')).toBe(fake);
    expect(new PaymentProviders([liqpay]).default('PLN')).toBeUndefined();
    expect(new PaymentProviders([]).available('UAH')).toEqual([]);
  });

  it('builds the configured providers from the config', () => {
    const values: Record<string, unknown> = {
      PAYMENT_PROVIDERS: ['liqpay', 'monobank', 'fake'],
      MONOBANK_TOKEN: 'token',
      MONOBANK_SANDBOX: false,
      MONOBANK_API_URL: 'https://api.monobank.ua',
      LIQPAY_PUBLIC_KEY: 'pub',
      LIQPAY_PRIVATE_KEY: 'priv',
      LIQPAY_SANDBOX: true,
      API_PUBLIC_URL: 'https://api.example.com',
    };
    const config = { get: (key: string) => values[key] };
    const list = createPaymentProviders(config as never);
    expect(list.map((p) => p.name)).toEqual(['liqpay', 'monobank', 'fake']);
    // monobank acquires in hryvnias only.
    const registry = new PaymentProviders(list);
    expect(registry.available('USD').map((p) => p.name)).toEqual([
      'liqpay',
      'fake',
    ]);
    values.PAYMENT_PROVIDERS = [];
    expect(createPaymentProviders(config as never)).toEqual([]);
  });
});

describe('FakePaymentProvider.parseWebhook', () => {
  it('reads { paymentId, status } and refuses anything else', () => {
    const event = fake.parseWebhook({
      headers: {},
      body: { paymentId: 'p1', status: 'completed' },
    });
    expect(event).toMatchObject({
      eventKey: 'p1:completed',
      paymentId: 'p1',
      outcome: 'completed',
    });
    for (const body of [null, {}, { paymentId: 'p', status: 'x' }]) {
      expect(() => fake.parseWebhook({ headers: {}, body })).toThrow(
        InvalidWebhookError,
      );
    }
  });
});
