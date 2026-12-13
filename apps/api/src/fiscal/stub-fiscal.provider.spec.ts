import { describe, expect, it } from 'vitest';
import type { FiscalDocumentInput } from './fiscal-provider.js';
import { StubFiscalProvider } from './stub-fiscal.provider.js';

const document: FiscalDocumentInput = {
  kind: 'shift_close',
  documentId: '0193f1a0-0000-7000-8000-000000000001',
  register: 'counter',
  locationId: 'l1',
  shiftId: 's1',
  cashier: { id: 'u1', name: 'Anna' },
  occurredAt: new Date('2026-12-13T10:00:00Z'),
  currency: 'UAH',
};

describe('StubFiscalProvider', () => {
  const provider = new StubFiscalProvider();

  it('is named stub', () => {
    expect(provider.name).toBe('stub');
  });

  it('derives the number and the reference from the document id', async () => {
    expect(await provider.register(document)).toEqual({
      fiscalNumber: `STUB-${document.documentId}`,
      providerRef: document.documentId,
      receiptUrl: null,
    });
  });

  it('answers the same registration for a repeated call', async () => {
    expect(await provider.register(document)).toEqual(
      await provider.register(document),
    );
  });
});
