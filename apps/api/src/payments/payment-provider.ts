/**
 * The seam to an external payment service (ADR-4). Several providers run
 * side by side (`PAYMENT_PROVIDERS`); each attempt records the provider that
 * opened it, and webhooks and status checks go to that one. The app talks to
 * a provider only through this interface.
 */
export interface PaymentProvider {
  /** Stored in `payments.provider`; stable, lowercase (`liqpay`, `monobank`). */
  readonly name: string;
  /** ISO 4217 codes the provider accepts; `['*']` = every currency. */
  readonly currencies: readonly string[];
  /**
   * Opens a payment at the provider. Called outside any database
   * transaction. Throwing means the outcome is unknown to the app: the
   * attempt is recorded as `failed` and the customer may try again.
   */
  createPayment(input: CreatePaymentInput): Promise<ProviderPaymentResult>;
  /**
   * Verifies a webhook of the provider and turns it into an event. Throws
   * `InvalidWebhookError` for a bad signature or payload. A promise when the
   * check needs the provider (monobank's public key); any other error means
   * the webhook could not be checked now and the provider should repeat it.
   */
  parseWebhook(request: WebhookRequest): ParsedWebhook | Promise<ParsedWebhook>;
  /**
   * Asks the provider for the status of an attempt (reconciliation). Absent
   * when the provider settles synchronously. Throws when the provider cannot
   * be reached or answers with an error.
   */
  fetchStatus?(payment: PaymentReference): Promise<ProviderStatus>;
  /**
   * Sends money back for a completed payment (PAY-03). Called outside any
   * database transaction. Absent when the provider cannot refund (the refund
   * is then refused before anything is stored).
   *
   * **Throwing means the outcome is unknown**: the provider may or may not
   * have paid the money back (a timeout, a dropped connection, an unreadable
   * answer). Never treat a throw as `failed`: the app leaves the refund
   * `pending` until `fetchRefundStatus` or a person settles it. Return
   * `failed` only when the provider clearly refused.
   */
  refund?(input: RefundInput): Promise<ProviderRefundResult>;
  /**
   * Asks what became of a refund whose outcome is unknown (PAY-04). Absent
   * when the provider does not report refunds one by one. `unknown` = no
   * final answer yet, the refund stays `pending`. Throws when the provider
   * cannot be reached or answers with an error.
   */
  fetchRefundStatus?(input: RefundInput): Promise<ProviderRefundStatus>;
  /**
   * What went back for a payment so far, in minor units (PAY-05): for a
   * provider that names no single refund but reports their sum. Null when the
   * sum is not final or the provider does not know the payment. Throws when
   * the provider cannot be reached or answers with an error.
   */
  fetchRefundedTotal?(payment: PaymentReference): Promise<bigint | null>;
}

/** An attempt as a status request names it. */
export interface PaymentReference {
  /** Our payment id. */
  paymentId: string;
  /** The provider's own id of the payment; null when it never answered with one. */
  providerRef: string | null;
}

export interface RefundInput {
  /** Our refund id, for the provider's records. */
  refundId: string;
  /** Our id of the payment being refunded (the provider's order reference). */
  paymentId: string;
  /** The provider's own id of the payment; null when it never answered with one. */
  providerRef: string | null;
  /** Minor units of `currency`, `> 0`. */
  amount: bigint;
  /** ISO 4217 code of the network currency. */
  currency: string;
}

/** What the provider answered to a refund request. */
export type ProviderRefundResult =
  | { status: 'completed'; providerRef: string | null }
  /** The provider refused; `reason` is its own text, never customer data. */
  | { status: 'failed'; reason: string };

/** What the provider knows about a refund made earlier. */
export type ProviderRefundStatus = ProviderRefundResult | { status: 'unknown' };

export interface CreatePaymentInput {
  /** Our payment id: the provider's idempotency key / order reference. */
  paymentId: string;
  orderNumber: string;
  /** Minor units of `currency`, `> 0`. */
  amount: bigint;
  /** ISO 4217 code of the network currency. */
  currency: string;
  /** The order's payment deadline; the provider session must not outlive it. */
  expiresAt: Date;
  /** Where the provider sends the customer back (the order page). */
  returnUrl: string;
  /** BCP 47 locale of the customer's page, for the provider's checkout. */
  language: string;
}

/** What the provider answered at once. */
export type ProviderPaymentResult =
  | { status: 'completed'; providerRef: string }
  | { status: 'failed'; providerRef: string | null; reason: string }
  /** The customer finishes at `redirectUrl`; a webhook settles it. */
  | { status: 'pending'; providerRef: string; redirectUrl: string };

/** The final outcome of an attempt, as `PaymentsService.settle` takes it. */
export type PaymentOutcome =
  | { status: 'completed'; providerRef: string | null }
  | { status: 'failed'; providerRef: string | null; reason: string };

/** A webhook request as the provider sent it. */
export interface WebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Body parsed by its `Content-Type`: an object for form or JSON bodies. */
  body: unknown;
  /**
   * The body as it was received, for signatures over the raw bytes. Absent
   * for an empty body or a content type the API does not parse.
   */
  rawBody?: Buffer;
}

/** A verified webhook, reduced to what the app acts on. */
export interface ParsedWebhook {
  /** Provider-specific idempotency key; unique with the provider name. */
  eventKey: string;
  /** Our payment id when the provider echoed it back; null when unknown. */
  paymentId: string | null;
  /** The provider's raw status. */
  status: string;
  outcome: 'completed' | 'failed' | 'pending' | 'ignored';
  providerRef: string | null;
  /** Minor units of `currency`; null when the event carries no amount. */
  amount: bigint | null;
  currency: string | null;
  /** Provider's explanation of a failure; never customer data. */
  reason?: string;
  /** What is stored in `payment_events.payload`. */
  payload: Record<string, unknown>;
  /**
   * The answer the provider expects once the webhook is stored (WayForPay: a
   * signed `accept`). Absent = any `200` will do.
   */
  reply?: Record<string, unknown>;
}

/** The provider's view of an attempt, for reconciliation. */
export type ProviderStatus =
  | {
      status: 'completed';
      providerRef: string | null;
      /** What the provider took, in minor units; checked against the attempt. */
      amount: bigint;
      currency: string;
    }
  | { status: 'failed'; providerRef: string | null; reason: string }
  | { status: 'pending' }
  | { status: 'not_found' };

/** A webhook with a bad signature or payload; answered `400`. */
export class InvalidWebhookError extends Error {
  constructor(message = 'Invalid webhook') {
    super(message);
    this.name = 'InvalidWebhookError';
  }
}

/**
 * Injection token of the providers enabled by `PAYMENT_PROVIDERS`, in
 * config order (an empty array when online payment is off). The
 * `PaymentProviders` registry wraps it.
 */
export const PAYMENT_PROVIDER_LIST = Symbol('PAYMENT_PROVIDER_LIST');
