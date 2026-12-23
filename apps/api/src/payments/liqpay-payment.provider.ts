import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type CreatePaymentInput,
  InvalidWebhookError,
  type ParsedWebhook,
  type PaymentProvider,
  type PaymentReference,
  type ProviderPaymentResult,
  type ProviderRefundResult,
  type ProviderStatus,
  type RefundInput,
  type WebhookRequest,
} from './payment-provider.js';

const CHECKOUT_URL = 'https://www.liqpay.ua/api/3/checkout';
const REQUEST_URL = 'https://www.liqpay.ua/api/request';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_REASON_LENGTH = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LiqPayOptions {
  publicKey: string;
  privateKey: string;
  /** Adds `sandbox: 1`; the `sandbox` status then counts as paid. */
  sandbox: boolean;
  /** Public base URL of this API; `server_url` is `<it>/payments/webhooks/liqpay`. */
  apiPublicUrl: string;
}

/** Outcome of a LiqPay status, before the sandbox rule of the instance. */
type Mapped = ParsedWebhook['outcome'];

/**
 * LiqPay Checkout API v3 (ADR-4). The checkout link is signed locally, so
 * opening an attempt needs no network call; the customer pays on LiqPay's
 * page and LiqPay posts the result to `server_url` (a form with `data` and
 * `signature`). `data` is base64 of JSON, `signature` is base64 of the SHA-1
 * digest of `private_key + data + private_key`.
 *
 * Never logs keys, signatures or the payload: it carries card and phone data.
 */
export class LiqPayProvider implements PaymentProvider {
  readonly name = 'liqpay';
  readonly currencies = ['UAH', 'USD', 'EUR'] as const;

  constructor(private readonly options: LiqPayOptions) {}

  createPayment(input: CreatePaymentInput): Promise<ProviderPaymentResult> {
    const params: Record<string, unknown> = {
      version: 3,
      public_key: this.options.publicKey,
      action: 'pay',
      // LiqPay documents `amount` as a number. Two decimals survive the
      // double exactly when printed back (JSON.stringify) below 2^53 / 100.
      amount: Number(formatAmount(input.amount)),
      currency: input.currency,
      description: `Order ${input.orderNumber}`,
      order_id: input.paymentId,
      result_url: input.returnUrl,
      server_url: `${this.options.apiPublicUrl}/payments/webhooks/liqpay`,
      language: input.language.toLowerCase().startsWith('uk') ? 'uk' : 'en',
      expired_date: input.expiresAt
        .toISOString()
        .slice(0, 19)
        .replace('T', ' '),
    };
    if (this.options.sandbox) params.sandbox = 1;
    const { data, signature } = this.sign(params);
    return Promise.resolve({
      status: 'pending',
      providerRef: input.paymentId,
      redirectUrl: `${CHECKOUT_URL}?data=${encodeURIComponent(data)}&signature=${encodeURIComponent(signature)}`,
    });
  }

  parseWebhook(request: WebhookRequest): ParsedWebhook {
    const body = request.body as { data?: unknown; signature?: unknown } | null;
    const data = body?.data;
    const signature = body?.signature;
    if (typeof data !== 'string' || typeof signature !== 'string') {
      throw new InvalidWebhookError();
    }
    if (!this.signatureMatches(data, signature)) {
      throw new InvalidWebhookError();
    }
    let decoded: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(
        Buffer.from(data, 'base64').toString('utf8'),
      );
      if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('not an object');
      }
      decoded = parsed as Record<string, unknown>;
    } catch {
      throw new InvalidWebhookError();
    }

    const status = decoded.status;
    const orderId = decoded.order_id;
    const liqpayId = decoded.payment_id;
    if (typeof status !== 'string') throw new InvalidWebhookError();
    const reference = liqpayId ?? orderId;
    if (
      (typeof reference !== 'string' && typeof reference !== 'number') ||
      `${reference}`.length === 0
    ) {
      throw new InvalidWebhookError();
    }
    const eventKey = `${reference}:${status}`;
    if (eventKey.length > 200) throw new InvalidWebhookError();

    const outcome = this.mapStatus(status);
    const failed = outcome === 'failed';
    const amount = parseAmount(decoded.amount);
    const currency =
      typeof decoded.currency === 'string'
        ? decoded.currency.toUpperCase()
        : null;
    // A payment is never settled without the amount check.
    if (outcome === 'completed' && (amount === null || currency === null)) {
      throw new InvalidWebhookError();
    }
    return {
      eventKey,
      paymentId:
        typeof orderId === 'string' && UUID.test(orderId)
          ? orderId.toLowerCase()
          : null,
      status,
      outcome,
      providerRef: idText(liqpayId),
      amount,
      currency,
      reason: failed ? failureReason(decoded, status) : undefined,
      payload: decoded,
    };
  }

  /** LiqPay finds a payment by our id (the `order_id` of the checkout). */
  async fetchStatus({
    paymentId,
  }: Pick<PaymentReference, 'paymentId'>): Promise<ProviderStatus> {
    const { data, signature } = this.sign({
      version: 3,
      public_key: this.options.publicKey,
      action: 'status',
      order_id: paymentId,
    });
    const response = await fetch(REQUEST_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data, signature }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`LiqPay status request answered ${response.status}`);
    }
    const body = (await response.json()) as Record<string, unknown>;
    if (body.err_code === 'payment_not_found') return { status: 'not_found' };
    const status = body.status;
    if (typeof status !== 'string') {
      // An API-level error (bad signature, limits ...), not a payment status.
      throw new Error(
        `LiqPay status request failed: ${idText(body.err_code) ?? 'unknown'}`,
      );
    }
    const providerRef = idText(body.payment_id);
    switch (this.mapStatus(status)) {
      case 'completed': {
        const amount = parseAmount(body.amount);
        if (amount === null || typeof body.currency !== 'string') {
          throw new Error('LiqPay status has no amount or currency');
        }
        return {
          status: 'completed',
          providerRef,
          amount,
          currency: body.currency.toUpperCase(),
        };
      }
      case 'failed':
        return {
          status: 'failed',
          providerRef,
          reason: failureReason(body, status),
        };
      default:
        return { status: 'pending' };
    }
  }

  /**
   * Refunds a payment through LiqPay's `refund` action, addressed by our
   * payment id (the `order_id` of the checkout). The request has no
   * idempotency key and LiqPay does not report refunded amounts, so a failure
   * to get a clear answer (HTTP error, timeout, unreadable body) throws and
   * the caller leaves the refund `pending` for a person to check. Only an
   * explicit error answer is `failed`.
   */
  async refund(input: RefundInput): Promise<ProviderRefundResult> {
    const { data, signature } = this.sign({
      version: 3,
      public_key: this.options.publicKey,
      action: 'refund',
      order_id: input.paymentId,
      amount: Number(formatAmount(input.amount)),
    });
    const response = await fetch(REQUEST_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data, signature }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`LiqPay refund request answered ${response.status}`);
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await response.json();
      if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('not an object');
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new Error('LiqPay refund answer is not readable');
    }
    const status = typeof body.status === 'string' ? body.status : null;
    if (body.result === 'error' || status === 'error' || status === 'failure') {
      return {
        status: 'failed',
        reason: failureReason(body, status ?? 'error'),
      };
    }
    // Only a final success counts: `reversed` (the documented answer),
    // `success`, or an `ok` without a status. An in-progress status
    // (`processing`, `wait_*` …) is not money paid back yet, so it is thrown
    // as unknown and the refund stays pending for a person to resolve.
    if (
      body.result === 'ok' &&
      (status === null || status === 'reversed' || status === 'success')
    ) {
      return { status: 'completed', providerRef: idText(body.payment_id) };
    }
    throw new Error(
      `LiqPay refund answer is not final (result ${String(body.result)}, status ${status ?? 'none'})`,
    );
  }

  /**
   * `success` pays; `sandbox` pays only when this instance runs sandbox
   * (a test payment must never confirm a real order); `failure` and `error`
   * fail; `reversed` and the subscription statuses are not ours to act on
   * (refunds are PAY-03); everything else is still in progress.
   */
  private mapStatus(status: string): Mapped {
    switch (status) {
      case 'success':
        return 'completed';
      case 'sandbox':
        return this.options.sandbox ? 'completed' : 'ignored';
      case 'failure':
      case 'error':
        return 'failed';
      case 'reversed':
      case 'subscribed':
      case 'unsubscribed':
        return 'ignored';
      default:
        return 'pending';
    }
  }

  private sign(params: Record<string, unknown>): {
    data: string;
    signature: string;
  } {
    const data = Buffer.from(JSON.stringify(params), 'utf8').toString('base64');
    return { data, signature: this.signatureOf(data) };
  }

  private signatureOf(data: string): string {
    const { privateKey } = this.options;
    return createHash('sha1')
      .update(privateKey + data + privateKey)
      .digest('base64');
  }

  private signatureMatches(data: string, signature: string): boolean {
    const expected = Buffer.from(this.signatureOf(data));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}

/** A LiqPay id or code as text; null when absent or not a string or number. */
function idText(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

/** Minor units to LiqPay's decimal string; every LiqPay currency has 2 digits. */
function formatAmount(minor: bigint): string {
  const whole = minor / 100n;
  const cents = (minor % 100n).toString().padStart(2, '0');
  return `${whole}.${cents}`;
}

/**
 * LiqPay's decimal (`100`, `100.5`, `"100.50"`) to minor units, without float
 * math. Absent = null; anything else malformed is an invalid webhook, because
 * the amount check must not be skipped by garbage.
 */
function parseAmount(value: unknown): bigint | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new InvalidWebhookError();
  }
  const match = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new InvalidWebhookError();
  return BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

/** The provider's own explanation, never customer data. */
function failureReason(body: Record<string, unknown>, status: string): string {
  const text = [body.err_description, body.err_code].find(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  return (text ?? `status ${status}`).slice(0, MAX_REASON_LENGTH);
}
