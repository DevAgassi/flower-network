import { MonobankWebhookKey } from './monobank-webhook-key.js';
import {
  type CreatePaymentInput,
  InvalidWebhookError,
  type ParsedWebhook,
  type PaymentProvider,
  type PaymentReference,
  type ProviderPaymentResult,
  type ProviderRefundResult,
  type ProviderRefundStatus,
  type ProviderStatus,
  type RefundInput,
  type WebhookRequest,
} from './payment-provider.js';

const REQUEST_TIMEOUT_MS = 10_000;
/** No invoice is opened when the order's payment deadline is closer than this. */
const MIN_VALIDITY_SECONDS = 60;
const MAX_REASON_LENGTH = 200;
const MAX_EVENT_KEY_LENGTH = 200;
/** ISO 4217 number of the hryvnia, the only currency monobank acquires in. */
const UAH = 980;
/** HTTP answers with which monobank documents that it did not take a request. */
const REFUSALS = new Set([400, 403, 404, 405, 429]);
/**
 * The merchant id of a test token (`test_A4EaPDryzz`). monobank does not
 * document it; seen in the example of a public SDK.
 */
const TEST_MERCHANT = /^test_/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MonobankOptions {
  /** The merchant token (`X-Token`); never logged. */
  token: string;
  /** Base URL of the monobank API, without a trailing slash. */
  apiUrl: string;
  /** Public base URL of this API; the webhook is `<it>/payments/webhooks/monobank`. */
  apiPublicUrl: string;
  /** Lets a test token open invoices: they are paid without real money. */
  sandbox: boolean;
}

type Json = Record<string, unknown>;

/**
 * Plata by mono, the acquiring API of monobank (PAY-04, ADR-4). An attempt is
 * an invoice with its own page; monobank reports its status in a webhook
 * signed with ECDSA over the raw body (`x-sign`), and answers the same object
 * to a status request. Amounts are integers in minor units, like ours.
 *
 * Never logs the token, signatures or a body: bodies carry card data.
 */
export class MonobankProvider implements PaymentProvider {
  readonly name = 'monobank';
  readonly currencies = ['UAH'] as const;
  private readonly webhookKey: MonobankWebhookKey;
  /** The merchant of the token, asked once; null until it is known. */
  private merchantId: string | null = null;

  constructor(private readonly options: MonobankOptions) {
    this.webhookKey = new MonobankWebhookKey(() => this.loadPublicKey());
  }

  async createPayment(
    input: CreatePaymentInput,
  ): Promise<ProviderPaymentResult> {
    if (!this.options.sandbox) {
      this.merchantId ??= await this.loadMerchantId();
      if (TEST_MERCHANT.test(this.merchantId)) {
        return {
          status: 'failed',
          providerRef: null,
          reason: 'MONOBANK_TOKEN is a test token and MONOBANK_SANDBOX is off',
        };
      }
    }
    const validity = Math.floor(
      (input.expiresAt.getTime() - Date.now()) / 1000,
    );
    if (validity < MIN_VALIDITY_SECONDS) {
      return {
        status: 'failed',
        providerRef: null,
        reason: 'too close to the payment deadline of the order',
      };
    }
    const answer = await this.post('/api/merchant/invoice/create', {
      amount: toNumber(input.amount),
      ccy: UAH,
      merchantPaymInfo: {
        reference: input.paymentId,
        destination: `Order ${input.orderNumber}`,
      },
      redirectUrl: input.returnUrl,
      webHookUrl: `${this.options.apiPublicUrl}/payments/webhooks/monobank`,
      validity,
      paymentType: 'debit',
    });
    const { invoiceId, pageUrl } = accepted(answer, 'invoice');
    if (!isText(invoiceId) || !isText(pageUrl)) {
      throw new Error('monobank invoice answer has no invoice id or page');
    }
    return { status: 'pending', providerRef: invoiceId, redirectUrl: pageUrl };
  }

  /**
   * Checks `x-sign` over the body as it was received, then reads the status.
   * Throws a plain error (answered with a server error, so monobank repeats
   * the webhook) when the public key cannot be loaded.
   */
  async parseWebhook(request: WebhookRequest): Promise<ParsedWebhook> {
    const signature = request.headers['x-sign'];
    if (!isText(signature) || !request.rawBody?.length) {
      throw new InvalidWebhookError();
    }
    const signed = await this.webhookKey.verifies(
      request.rawBody,
      Buffer.from(signature, 'base64'),
    );
    if (!signed) throw new InvalidWebhookError();

    const invoice = parseObject(request.rawBody.toString('utf8'));
    if (!invoice || !isText(invoice.invoiceId) || !isText(invoice.status)) {
      throw new InvalidWebhookError();
    }
    const { invoiceId, status } = invoice;
    // One status can be sent again with a change (a refund keeps `success`),
    // so the time of the change is a part of the key.
    const changedAt = isText(invoice.modifiedDate) ? invoice.modifiedDate : '';
    const eventKey = `${invoiceId}:${status}:${changedAt}`;
    if (eventKey.length > MAX_EVENT_KEY_LENGTH) throw new InvalidWebhookError();

    const outcome = webhookOutcome(status);
    const amount = minorUnits(invoice.amount);
    const currency = currencyCode(invoice.ccy);
    // A payment is never settled without the amount check.
    if (outcome === 'completed' && (amount === null || currency === null)) {
      throw new InvalidWebhookError();
    }
    const { reference } = invoice;
    return {
      eventKey,
      paymentId:
        isText(reference) && UUID.test(reference)
          ? reference.toLowerCase()
          : null,
      status,
      outcome,
      providerRef: invoiceId,
      amount,
      currency,
      reason: outcome === 'failed' ? failureReason(invoice, status) : undefined,
      payload: invoice,
    };
  }

  async fetchStatus(payment: PaymentReference): Promise<ProviderStatus> {
    // Without an invoice id the customer never got the payment page.
    if (payment.providerRef === null) return { status: 'not_found' };
    const answer = await this.requestInvoice(payment.providerRef);
    if (answer.status === 404 && answer.body?.errCode === 'NOT_FOUND') {
      return { status: 'not_found' };
    }
    const invoice = accepted(answer, 'status');
    const { status } = invoice;
    switch (status) {
      case 'success': {
        const amount = minorUnits(invoice.amount);
        const currency = currencyCode(invoice.ccy);
        if (amount === null || currency === null) {
          throw new Error('monobank status has no amount or currency');
        }
        return {
          status: 'completed',
          providerRef: payment.providerRef,
          amount,
          currency,
        };
      }
      case 'failure':
      case 'expired':
      // Asked only while the attempt is pending: the money was taken and
      // went back before we learned about it.
      case 'reversed':
        return {
          status: 'failed',
          providerRef: payment.providerRef,
          reason: failureReason(invoice, status),
        };
      default:
        if (!isText(status)) throw new Error('monobank status is not readable');
        return { status: 'pending' };
    }
  }

  /**
   * Returns money through the `cancel` action with our refund id as `extRef`.
   * `success` and `failure` are final, and so is a documented refusal of the
   * request. `processing`, a timeout, a server error or an unreadable answer
   * throws: the refund stays `pending` and is never sent again;
   * `fetchRefundStatus` finds out what became of it.
   */
  async refund(input: RefundInput): Promise<ProviderRefundResult> {
    if (input.providerRef === null) {
      return { status: 'failed', reason: 'the payment has no invoice id' };
    }
    const answer = await this.post('/api/merchant/invoice/cancel', {
      invoiceId: input.providerRef,
      extRef: input.refundId,
      amount: toNumber(input.amount),
    });
    if (REFUSALS.has(answer.status) && isText(answer.body?.errCode)) {
      return { status: 'failed', reason: errorText(answer.body) };
    }
    const { status } = accepted(answer, 'refund');
    if (status === 'success') return { status: 'completed', providerRef: null };
    if (status === 'failure') {
      return { status: 'failed', reason: 'status failure' };
    }
    throw new Error(
      `monobank refund answer is not final (status ${isText(status) ? status : 'none'})`,
    );
  }

  /**
   * Looks our refund up in the invoice's `cancelList` by `extRef`. A refund
   * that is not there, or still `processing`, is `unknown`: the request may
   * be on its way.
   */
  async fetchRefundStatus(input: RefundInput): Promise<ProviderRefundStatus> {
    if (input.providerRef === null) return { status: 'unknown' };
    const invoice = accepted(
      await this.requestInvoice(input.providerRef),
      'status',
    );
    const list: unknown[] = Array.isArray(invoice.cancelList)
      ? invoice.cancelList
      : [];
    const ours = list
      .filter(isObject)
      .filter((item) => item.extRef === input.refundId);
    const done = ours.find((item) => item.status === 'success');
    if (done) {
      if (minorUnits(done.amount) !== input.amount) {
        throw new Error('monobank returned another amount');
      }
      const reference = [done.rrn, done.approvalCode].find(isText);
      return { status: 'completed', providerRef: reference ?? null };
    }
    return ours.length > 0 && ours.every((item) => item.status === 'failure')
      ? { status: 'failed', reason: 'status failure' }
      : { status: 'unknown' };
  }

  private requestInvoice(invoiceId: string): Promise<Answer> {
    const query = new URLSearchParams({ invoiceId }).toString();
    return this.get(`/api/merchant/invoice/status?${query}`);
  }

  private async loadMerchantId(): Promise<string> {
    const answer = await this.get('/api/merchant/details');
    const { merchantId } = accepted(answer, 'merchant');
    if (!isText(merchantId)) throw new Error('monobank sent no merchant id');
    return merchantId;
  }

  private async loadPublicKey(): Promise<string> {
    const answer = await this.get('/api/merchant/pubkey');
    const { key } = accepted(answer, 'public key');
    if (!isText(key)) throw new Error('monobank sent no public key');
    return key;
  }

  private get(path: string): Promise<Answer> {
    return this.request(path, {});
  }

  private post(path: string, body: Json): Promise<Answer> {
    return this.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async request(
    path: string,
    init: { method?: 'POST'; headers?: Record<string, string>; body?: string },
  ): Promise<Answer> {
    const response = await fetch(`${this.options.apiUrl}${path}`, {
      ...init,
      headers: { ...init.headers, 'x-token': this.options.token },
      // The token must not follow a redirect to another host.
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return {
      status: response.status,
      body: parseObject(await response.text()),
    };
  }
}

/** An HTTP answer; `body` is null when it is not a JSON object. */
interface Answer {
  status: number;
  body: Json | null;
}

/** The body of a `200`, or an error that names what was asked. */
function accepted(answer: Answer, what: string): Json {
  if (answer.status !== 200) {
    throw new Error(
      `monobank ${what} request answered ${answer.status}: ${errorText(answer.body)}`,
    );
  }
  if (!answer.body) throw new Error(`monobank ${what} answer is not readable`);
  return answer.body;
}

/**
 * `reversed` is a refund, which has its own flow, and holds are not used;
 * neither may touch a payment, and neither may a status we do not know.
 */
function webhookOutcome(status: string): ParsedWebhook['outcome'] {
  switch (status) {
    case 'success':
      return 'completed';
    case 'failure':
    case 'expired':
      return 'failed';
    case 'created':
    case 'processing':
      return 'pending';
    default:
      return 'ignored';
  }
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseObject(text: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Minor units for a JSON body; an amount a double cannot hold is refused. */
function toNumber(minor: bigint): number {
  const value = Number(minor);
  if (!Number.isSafeInteger(value)) throw new Error('The amount is too large');
  return value;
}

function minorUnits(value: unknown): bigint | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? BigInt(value)
    : null;
}

/** ISO 4217 letters of a number; another currency keeps its number and never matches ours. */
function currencyCode(value: unknown): string | null {
  if (typeof value !== 'number') return null;
  return value === UAH ? 'UAH' : String(value);
}

/** monobank's own explanation of a failed payment, never customer data. */
function failureReason(invoice: Json, status: string): string {
  const code = isText(invoice.errCode) ? ` (${invoice.errCode})` : '';
  const text = isText(invoice.failureReason)
    ? invoice.failureReason
    : `status ${status}`;
  return `${text}${code}`.slice(0, MAX_REASON_LENGTH);
}

/** `errCode: errText` of an error answer. */
function errorText(body: Json | null): string {
  const parts = [body?.errCode, body?.errText].filter(isText);
  return (parts.join(': ') || 'no details').slice(0, MAX_REASON_LENGTH);
}
