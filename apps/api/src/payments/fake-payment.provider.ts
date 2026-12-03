import type {
  CreatePaymentInput,
  PaymentProvider,
  ProviderPaymentResult,
} from './payment-provider.js';

/**
 * Development and test stand-in for a payment provider: accepts every
 * payment at once. Never allowed in production (`PAYMENT_PROVIDER=fake` fails
 * the config validation there); the real provider comes with PAY-02.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';

  createPayment(input: CreatePaymentInput): Promise<ProviderPaymentResult> {
    return Promise.resolve({
      status: 'completed',
      providerRef: `fake_${input.paymentId}`,
    });
  }
}
