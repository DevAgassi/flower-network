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
  register(document: FiscalDocumentInput): Promise<FiscalRegistration>;
}

/** Who made the operation: the PRRO signs it in a cashier's name. */
export interface FiscalCashier {
  id: string;
  name: string;
}

interface FiscalDocumentBase {
  /** `fiscal_documents.id`; the idempotency key at the provider. */
  documentId: string;
  /** The store: one counter = one register. */
  locationId: string;
  /** The cash shift the document belongs to. */
  cashShiftId: string;
  cashier: FiscalCashier;
  /** When the operation happened (the row's `created_at`). */
  occurredAt: Date;
  /** ISO 4217 code of the network currency. */
  currency: string;
}

/** Opens the fiscal shift of the store's register. */
export interface FiscalShiftOpen extends FiscalDocumentBase {
  kind: 'shift_open';
  /** Counted cash put into the drawer at open, minor units (may be 0). */
  openingCash: bigint;
}

/** Closes the fiscal shift: the Z-report. */
export interface FiscalShiftClose extends FiscalDocumentBase {
  kind: 'shift_close';
}

/** A service receipt: cash put into or taken out of the drawer. */
export interface FiscalServiceReceipt extends FiscalDocumentBase {
  kind: 'cash_in' | 'cash_out';
  /** Minor units, > 0. */
  amount: bigint;
}

/** A sale or a return receipt. */
export interface FiscalReceipt extends FiscalDocumentBase {
  kind: 'sale' | 'return';
  /** Cash in the drawer or a card on the shop's bank terminal. */
  method: 'cash' | 'card';
  /** Minor units, > 0; the sum of the lines' amounts. */
  amount: bigint;
  /** The order number shown on the receipt. */
  orderNumber: string;
  lines: readonly ReceiptLine[];
  /**
   * For a return: the provider's reference of the sale it returns, null when
   * that sale was not registered (made before fiscalization, or `failed`).
   */
  relatedProviderRef: string | null;
}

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

/** Topic of the outbox message that wakes the registrar of a store. */
export const FISCAL_DOCUMENT_RECORDED_TOPIC = 'fiscal.document.recorded';

/** Payload of `fiscal.document.recorded`; the key is the location id. */
export interface FiscalDocumentRecordedPayload {
  locationId: string;
  documentId: string;
}
