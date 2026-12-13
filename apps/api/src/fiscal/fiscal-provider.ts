import type { ReceiptLine } from './receipt-lines.js';

/**
 * The seam to a software cash register (PRRO) provider (FSC-01). The stub is
 * the first implementation; a real provider (FSC-03) becomes another one.
 * Nothing outside a provider knows its API.
 *
 * Contract of `register`:
 * - `documentId` is the idempotency key: registering the same document again
 *   (after a lost answer) returns the first registration, never a second
 *   receipt;
 * - it answers or throws within 10 s (the registrar holds the store's queue
 *   while it waits);
 * - it throws `PermanentFiscalError` when the provider rejects the document
 *   and retrying cannot help; any other error is transient and retried;
 * - error messages carry no keys, tokens or personal data (they are stored in
 *   `fiscal_documents.last_error`).
 */
export interface FiscalProvider {
  /** Stored in `fiscal_documents.provider`; stable, lowercase (`stub`). */
  readonly name: string;
  /**
   * Whether the provider has this register (FSC-03). A register it does not
   * have is not fiscalized: nothing is recorded for it, as with `none`.
   */
  covers(register: FiscalRegisterRef): boolean;
  /**
   * Whether the provider can register cash receipts rounded to `step` (POS-07,
   * minor units). A cash shift whose step it does not support cannot open.
   */
  supportsCashRoundingStep(step: number): boolean;
  register(document: FiscalDocumentInput): Promise<FiscalRegistration>;
}

/** Who made a counter operation: the PRRO signs it in a cashier's name. */
export interface FiscalCashier {
  id: string;
  name: string;
}

/**
 * Which register signs the document: a store's counter (`locationId`), or the
 * network's online register (FSC-02).
 */
export type FiscalRegisterRef =
  | { register: 'counter'; locationId: string }
  | { register: 'online'; locationId: null };

type FiscalDocumentBase = FiscalRegisterRef & {
  /** `fiscal_documents.id`; the idempotency key at the provider. */
  documentId: string;
  /** The fiscal shift: the cash shift (counter) or the online shift. */
  shiftId: string;
  /**
   * Counter: the person at the till. Online: null, the online register signs
   * with its own cashier.
   */
  cashier: FiscalCashier | null;
  /** When the operation happened (the row's `created_at`). */
  occurredAt: Date;
  /** ISO 4217 code of the network currency. */
  currency: string;
};

/** Opens the fiscal shift of the register. */
export type FiscalShiftOpen = FiscalDocumentBase & {
  kind: 'shift_open';
  /** Counted cash put into the drawer at open, minor units; 0 online. */
  openingCash: bigint;
};

/** Closes the fiscal shift: the Z-report. */
export type FiscalShiftClose = FiscalDocumentBase & {
  kind: 'shift_close';
};

/** A service receipt: cash put into or taken out of the drawer (counter only). */
export type FiscalServiceReceipt = FiscalDocumentBase & {
  kind: 'cash_in' | 'cash_out';
  /** Minor units, > 0. */
  amount: bigint;
};

/** A sale or a return receipt. */
export type FiscalReceipt = FiscalDocumentBase & {
  kind: 'sale' | 'return';
  /**
   * Counter: cash in the drawer or a card on the shop's bank terminal.
   * Online: always `card`, paid through `paymentProvider`.
   */
  method: 'cash' | 'card';
  /** Minor units, > 0; the sum of the lines' amounts. */
  amount: bigint;
  /**
   * Signed cash rounding (POS-07): the drawer moved `amount + cashRounding`.
   * 0 for a card receipt and online.
   */
  cashRounding: bigint;
  /** The shift's cash rounding step; null when cash is not rounded, and online. */
  cashRoundingStep: number | null;
  /** The order number shown on the receipt. */
  orderNumber: string;
  lines: readonly ReceiptLine[];
  /**
   * For a return: the provider's reference of the sale it returns, null when
   * that sale was not registered (made before fiscalization, or `failed`).
   */
  relatedProviderRef: string | null;
  /** Online only: `payments.provider` that moved the money; null at the counter. */
  paymentProvider: string | null;
  /** Online only: the payment's or refund's reference at that provider. */
  paymentRef: string | null;
};

export type FiscalDocumentInput =
  FiscalShiftOpen | FiscalShiftClose | FiscalServiceReceipt | FiscalReceipt;

/** What the provider answers for a registered document. */
export interface FiscalRegistration {
  /** The fiscal number the tax service gave the document. */
  fiscalNumber: string;
  /** The provider's own id of the document. */
  providerRef: string;
  /** A public link to the receipt, when the provider has one. */
  receiptUrl: string | null;
}

/** The provider will not accept this document however often it is retried. */
export class PermanentFiscalError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PermanentFiscalError';
  }
}

/**
 * Injection token of the provider enabled by `FISCAL_PROVIDER`, or `null`
 * when fiscalization is off (`none`). The `FiscalProviders` registry wraps it.
 */
export const FISCAL_PROVIDER = Symbol('FISCAL_PROVIDER');

/** Topic of the outbox message that wakes the registrar of a register. */
export const FISCAL_DOCUMENT_RECORDED_TOPIC = 'fiscal.document.recorded';

/**
 * Payload of `fiscal.document.recorded`; the key is the queue key
 * (`fiscalQueueKey`). Messages written before FSC-02 have no `register`: they
 * are counter documents.
 */
export interface FiscalDocumentRecordedPayload {
  register?: 'counter' | 'online';
  /** The counter's store; null for the online register. */
  locationId: string | null;
  documentId: string;
}

/** One registration queue: a store's counter, or the online register. */
export type FiscalQueue =
  { register: 'counter'; locationId: string } | { register: 'online' };

/** The online register's queue. */
export const ONLINE_QUEUE: FiscalQueue = { register: 'online' };

/** Outbox key and advisory-lock name of a queue: the store id, or `online`. */
export function fiscalQueueKey(queue: FiscalQueue): string {
  return queue.register === 'online' ? 'online' : queue.locationId;
}
