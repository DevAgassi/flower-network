import { createHmac, timingSafeEqual } from 'node:crypto';
import { formatAmount, parseAmount } from './decimal-amount.js';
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

const REQUEST_TIMEOUT_MS = 10_000;
/** No page is opened when the order's payment deadline is closer than this. */
const MIN_LIFETIME_SECONDS = 60;
const MAX_REASON_LENGTH = 200;
const MAX_EVENT_KEY_LENGTH = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reason codes of WayForPay (https://wiki.wayforpay.com/view/852131). */
const REASON = {
  ok: '1100',
  formatError: '1109',
  orderNotFound: '1127',
  scriptError: '1129',
  inProcessing: '1131',
  pending: '1134',
  refundInProcessing: '1138',
} as const;

/** Reasons with which a `Declined` refund may still have been taken on. */
const UNCLEAR_REFUND: ReadonlySet<string> = new Set([
  REASON.scriptError,
  REASON.inProcessing,
  REASON.pending,
  REASON.refundInProcessing,
]);

export interface WayForPayOptions {
  /** The login of the merchant (`merchantAccount`). */
  merchantAccount: string;
  /** Signs every message in both directions; never logged. */
  secretKey: string;
  /** The shop's host name, as registered with WayForPay. */
  merchantDomain: string;
  /** Address of the merchant API. */
  apiUrl: string;
  /** Address the purchase form is posted to. */
  payUrl: string;
  /** Public base URL of this API; the callback is `<it>/payments/webhooks/wayforpay`. */
  apiPublicUrl: string;
}

type Json = Record<string, unknown>;

/**
 * WayForPay (PAY-05, ADR-4). An attempt is a purchase whose `orderReference`
 * is our payment id; WayForPay answers with the address of its payment page,
 * posts the status to `serviceUrl` and repeats that for four days until it
 * gets a signed `accept`. Messages are signed with HMAC-MD5 over some of
 * their fields, joined with `;`. Amounts are decimals in major units.
 *
 * `Declined` is also how WayForPay reports an unknown order and a request it
 * refused, so a payment fails only on a status that carries its amount.
 *
 * Never logs the secret key, signatures or a body: bodies carry card data.
 */
export class WayForPayProvider implements PaymentProvider {
  readonly name = 'wayforpay';
  readonly currencies = ['UAH'] as const;

  constructor(private readonly options: WayForPayOptions) {}

  async createPayment(
    input: CreatePaymentInput,
  ): Promise<ProviderPaymentResult> {
    const now = Date.now();
    const lifetime = Math.floor((input.expiresAt.getTime() - now) / 1000);
    if (lifetime < MIN_LIFETIME_SECONDS) {
      return {
        status: 'failed',
        providerRef: null,
        reason: 'too close to the payment deadline of the order',
      };
    }
    const { merchantAccount, merchantDomain } = this.options;
    const orderDate = String(Math.floor(now / 1000));
    const amount = formatAmount(input.amount);
    const product = `Order ${input.orderNumber}`;
    const count = '1';
    const form = new URLSearchParams({
      merchantAccount,
      merchantDomainName: merchantDomain,
      merchantAuthType: 'SimpleSignature',
      // The money is taken at once: holds are not used.
      merchantTransactionType: 'SALE',
      merchantTransactionSecureType: 'AUTO',
      orderReference: input.paymentId,
      orderDate,
      orderTimeout: String(lifetime),
      orderLifetime: String(lifetime),
      amount,
      currency: input.currency,
      'productName[]': product,
      'productCount[]': count,
      'productPrice[]': amount,
      language: input.language.toLowerCase().startsWith('uk') ? 'UA' : 'EN',
      returnUrl: input.returnUrl,
      serviceUrl: `${this.options.apiPublicUrl}/payments/webhooks/wayforpay`,
      merchantSignature: this.sign([
        merchantAccount,
        merchantDomain,
        input.paymentId,
        orderDate,
        amount,
        input.currency,
        product,
        count,
        amount,
      ]),
    });
    // `offline` answers with the address of the page instead of the page.
    const answer = await this.post(
      `${this.options.payUrl}?behavior=offline`,
      form.toString(),
      'application/x-www-form-urlencoded',
    );
    if (!isText(answer.url)) {
      throw new Error(`WayForPay opened no payment page: ${reasonOf(answer)}`);
    }
    return {
      status: 'pending',
      providerRef: input.paymentId,
      redirectUrl: answer.url,
    };
  }

  /**
   * Checks the signature, then reads the status. WayForPay sends JSON but
   * labels it `application/x-www-form-urlencoded`, so only the raw body is
   * read. The event key is made of signed fields alone: a changed copy of a
   * callback cannot become a new event.
   */
  parseWebhook(request: WebhookRequest): ParsedWebhook {
    const event = parseObject(request.rawBody?.toString('utf8') ?? '');
    if (!event || !this.isSigned(event)) throw new InvalidWebhookError();
    const { orderReference, transactionStatus: status } = event;
    if (
      event.merchantAccount !== this.options.merchantAccount ||
      !isText(orderReference) ||
      !isText(status)
    ) {
      throw new InvalidWebhookError();
    }
    const eventKey = `${orderReference}:${status}:${text(event.reasonCode)}`;
    if (eventKey.length > MAX_EVENT_KEY_LENGTH) throw new InvalidWebhookError();

    const outcome = webhookOutcome(status);
    const amount = amountOf(event);
    const currency = isText(event.currency)
      ? event.currency.toUpperCase()
      : null;
    // A payment is never settled without the amount check.
    if (outcome === 'completed' && (amount === null || currency === null)) {
      throw new InvalidWebhookError();
    }
    // The token can charge the card again: it is not kept.
    const { recToken: _recToken, ...payload } = event;
    return {
      eventKey,
      paymentId: UUID.test(orderReference)
        ? orderReference.toLowerCase()
        : null,
      status,
      outcome,
      providerRef: orderReference,
      amount,
      currency,
      reason: outcome === 'failed' ? reasonOf(event) : undefined,
      payload,
      reply: this.accept(orderReference),
    };
  }

  async fetchStatus({
    paymentId,
  }: Pick<PaymentReference, 'paymentId'>): Promise<ProviderStatus> {
    const answer = await this.requestStatus(paymentId);
    if (!answer) return { status: 'not_found' };
    const { transactionStatus: status, amount, currency } = answer;
    switch (status) {
      case 'Approved':
        return {
          status: 'completed',
          providerRef: paymentId,
          amount,
          currency,
        };
      case 'Declined':
      case 'Expired':
        return {
          status: 'failed',
          providerRef: paymentId,
          reason: reasonOf(answer.body),
        };
      case 'Refunded':
      case 'Voided':
        // Asked only while the attempt is pending: the money was taken and
        // went back before we learned about it.
        if (refundedTotal(answer) === amount) {
          return {
            status: 'failed',
            providerRef: paymentId,
            reason: 'refunded in the merchant cabinet',
          };
        }
        throw new Error('WayForPay refunded a part of an unsettled payment');
      default:
        return { status: 'pending' };
    }
  }

  /**
   * Returns money through the `REFUND` request. `Refunded` and `Voided` are
   * final, and so is a clear refusal. `RefundInProcessing` (the merchant
   * balance is too low, the refund waits for money), a timeout or an
   * unreadable answer throws: the refund stays `pending` and is never sent
   * again; `fetchRefundedTotal` tells whether the money went.
   */
  async refund(input: RefundInput): Promise<ProviderRefundResult> {
    const amount = formatAmount(input.amount);
    const answer = await this.call(
      'REFUND',
      input.paymentId,
      { amount, currency: input.currency, comment: `Refund ${input.refundId}` },
      [amount, input.currency],
    );
    // The wiki writes the status both as `Refunded` and as `refunded`.
    const status = text(answer.transactionStatus).toLowerCase();
    const reason = text(answer.reasonCode);
    if (
      (status === 'refunded' || status === 'voided') &&
      reason === REASON.ok
    ) {
      return { status: 'completed', providerRef: null };
    }
    if (
      (status === 'declined' && !UNCLEAR_REFUND.has(reason)) ||
      // The request was not even read; this answer has no status.
      (status === '' && reason === REASON.formatError)
    ) {
      return { status: 'failed', reason: reasonOf(answer) };
    }
    throw new Error(
      `WayForPay refund answer is not final: ${reasonOf(answer)}`,
    );
  }

  /**
   * What went back for the payment so far. WayForPay names no single refund,
   * only their sum. Null while one of them is still in processing, because
   * the wiki does not say whether the sum counts it already.
   */
  async fetchRefundedTotal({
    paymentId,
  }: Pick<PaymentReference, 'paymentId'>): Promise<bigint | null> {
    const answer = await this.requestStatus(paymentId);
    return answer && refundedTotal(answer);
  }

  /** The state of a purchase, or null when WayForPay does not know it. */
  private async requestStatus(paymentId: string): Promise<Purchase | null> {
    const body = await this.call('CHECK_STATUS', paymentId);
    if (text(body.reasonCode) === REASON.orderNotFound) return null;
    const { transactionStatus } = body;
    const amount = amountOf(body);
    if (
      !isText(transactionStatus) ||
      amount === null ||
      !isText(body.currency) ||
      text(body.orderReference).toLowerCase() !== paymentId.toLowerCase()
    ) {
      // A refused request looks like a declined payment without an amount.
      throw new Error(`WayForPay status request failed: ${reasonOf(body)}`);
    }
    return {
      transactionStatus,
      amount,
      currency: body.currency.toUpperCase(),
      body,
    };
  }

  /** A request of the merchant API; `signed` are its extra signed fields. */
  private call(
    transactionType: 'CHECK_STATUS' | 'REFUND',
    orderReference: string,
    fields: Json = {},
    signed: string[] = [],
  ): Promise<Json> {
    const { merchantAccount, apiUrl } = this.options;
    return this.post(
      apiUrl,
      JSON.stringify({
        transactionType,
        merchantAccount,
        orderReference,
        ...fields,
        merchantSignature: this.sign([
          merchantAccount,
          orderReference,
          ...signed,
        ]),
        apiVersion: 1,
      }),
      'application/json',
    );
  }

  private async post(
    url: string,
    body: string,
    contentType: string,
  ): Promise<Json> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`WayForPay answered ${response.status}`);
    }
    // JSON comes labelled as text/html, too.
    const answer = parseObject(await response.text());
    if (!answer) throw new Error('WayForPay answer is not readable');
    return answer;
  }

  /** The answer that stops WayForPay from repeating a callback. */
  private accept(orderReference: string): Json {
    const status = 'accept';
    const time = Math.floor(Date.now() / 1000);
    return {
      orderReference,
      status,
      time,
      signature: this.sign([orderReference, status, String(time)]),
    };
  }

  private isSigned(event: Json): boolean {
    const { merchantSignature } = event;
    if (!isText(merchantSignature)) return false;
    const expected = Buffer.from(
      this.sign([
        text(event.merchantAccount),
        text(event.orderReference),
        text(event.amount),
        text(event.currency),
        text(event.authCode),
        text(event.cardPan),
        text(event.transactionStatus),
        text(event.reasonCode),
      ]),
    );
    const given = Buffer.from(merchantSignature.toLowerCase());
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private sign(values: string[]): string {
    return createHmac('md5', this.options.secretKey)
      .update(values.join(';'), 'utf8')
      .digest('hex');
  }
}

/** A purchase WayForPay knows. */
interface Purchase {
  transactionStatus: string;
  amount: bigint;
  currency: string;
  body: Json;
}

/**
 * A refund has its own flow, so its statuses never touch a payment, and
 * neither does a status we do not know.
 */
function webhookOutcome(status: string): ParsedWebhook['outcome'] {
  switch (status) {
    case 'Approved':
      return 'completed';
    case 'Declined':
    case 'Expired':
      return 'failed';
    case 'InProcessing':
    case 'Pending':
    case 'WaitingAuthComplete':
      return 'pending';
    default:
      return 'ignored';
  }
}

function refundedTotal({ transactionStatus, amount, body }: Purchase) {
  switch (transactionStatus) {
    // A partial void does not exist (reason 1141): all of it went back.
    case 'Voided':
      return amount;
    case 'Refunded':
    case 'Approved':
      return parseAmount(body.refundAmount);
    default:
      return null;
  }
}

/** The amount of a message; null when absent or empty (an unknown order). */
function amountOf(body: Json): bigint | null {
  return body.amount === '' ? null : parseAmount(body.amount);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** A field as WayForPay signs it: numbers in their shortest form, null as empty. */
function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

function parseObject(source: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(source);
    return typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Json)
      : null;
  } catch {
    return null;
  }
}

/** WayForPay's own explanation (`Order Not Found (1127)`), never customer data. */
function reasonOf(body: Json): string {
  const code = text(body.reasonCode);
  const reason = text(body.reason) || 'no details';
  return `${reason}${code && ` (${code})`}`.slice(0, MAX_REASON_LENGTH);
}
