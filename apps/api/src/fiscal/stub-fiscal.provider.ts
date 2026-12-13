import type {
  FiscalDocumentInput,
  FiscalProvider,
  FiscalRegistration,
} from './fiscal-provider.js';

/**
 * Fiscal provider for development, tests and demos (FSC-01): registers every
 * document at once and only keeps it locally (the `fiscal_documents` row is
 * the stored receipt). Its numbers look like fiscal numbers but are not, so
 * it is refused in production.
 *
 * Idempotent by construction: the number and the reference derive from the
 * document id, so a repeated call returns the same registration.
 */
export class StubFiscalProvider implements FiscalProvider {
  readonly name = 'stub';

  /** Every store's counter and the online register. */
  covers(): boolean {
    return true;
  }

  /** Any step: the stub keeps the rounding on the document row. */
  supportsCashRoundingStep(): boolean {
    return true;
  }

  async register(document: FiscalDocumentInput): Promise<FiscalRegistration> {
    return {
      fiscalNumber: `STUB-${document.documentId}`,
      providerRef: document.documentId,
      receiptUrl: null,
    };
  }
}
