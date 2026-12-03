/**
 * The seam to an external payment service (ADR-4). The concrete provider
 * comes with PAY-02; until then `FakePaymentProvider` stands in outside
 * production. The app talks to a provider only through this interface.
 */
export interface PaymentProvider {
  /** Stored in `payments.provider`; stable, lowercase (`fake`, …). */
  readonly name: string;
  /**
   * Opens a payment at the provider. Called outside any database
   * transaction. Throwing means the outcome is unknown to the app: the
   * attempt is recorded as `failed` and the customer may try again.
   */
  createPayment(input: CreatePaymentInput): Promise<ProviderPaymentResult>;
}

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
}

/** What the provider answered at once. */
export type ProviderPaymentResult =
  | { status: 'completed'; providerRef: string }
  | { status: 'failed'; providerRef: string | null; reason: string }
  /** The customer finishes at `redirectUrl`; a webhook settles it (PAY-02). */
  | { status: 'pending'; providerRef: string; redirectUrl: string };

/** The final outcome of an attempt, as `PaymentsService.settle` takes it. */
export type PaymentOutcome =
  | { status: 'completed'; providerRef: string | null }
  | { status: 'failed'; providerRef: string | null; reason: string };

/**
 * Injection token of the configured provider; `null` when online payment
 * is off (`PAYMENT_PROVIDER=none`).
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
