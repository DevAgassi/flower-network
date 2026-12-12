import {
  type CreatePaymentInput,
  InvalidWebhookError,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderPaymentResult,
  type ProviderRefundResult,
  type RefundInput,
  type WebhookRequest,
} from './payment-provider.js';

/**
 * Development and test stand-in for a payment provider: accepts every
 * payment at once. Never allowed in production (`PAYMENT_PROVIDERS=fake`
 * fails the config validation there). Its webhook is an unsigned JSON
 * `{ paymentId, status }`, which is why it must never run in production.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  readonly currencies = ['*'] as const;

  createPayment(input: CreatePaymentInput): Promise<ProviderPaymentResult> {
    return Promise.resolve({
      status: 'completed',
      providerRef: `fake_${input.paymentId}`,
    });
  }

  /** Refunds at once, like `createPayment` pays at once. */
  refund(input: RefundInput): Promise<ProviderRefundResult> {
    return Promise.resolve({
      status: 'completed',
      providerRef: `fake-refund-${input.refundId}`,
    });
  }

  parseWebhook(request: WebhookRequest): ParsedWebhook {
    const body = request.body as
      { paymentId?: unknown; status?: unknown } | null | undefined;
    const status = body?.status;
    if (
      typeof body?.paymentId !== 'string' ||
      (status !== 'completed' && status !== 'failed')
    ) {
      throw new InvalidWebhookError();
    }
    return {
      eventKey: `${body.paymentId}:${status}`,
      paymentId: body.paymentId,
      status,
      outcome: status,
      providerRef: `fake_${body.paymentId}`,
      amount: null,
      currency: null,
      reason: status === 'failed' ? 'fake failure' : undefined,
      payload: { paymentId: body.paymentId, status },
    };
  }
}
