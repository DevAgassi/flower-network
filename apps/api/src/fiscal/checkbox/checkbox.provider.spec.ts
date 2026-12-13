import { describe, expect, it } from 'vitest';
import {
  PermanentFiscalError,
  type FiscalDocumentInput,
  type FiscalReceipt,
} from '../fiscal-provider.js';
import {
  CheckboxRejectedError,
  type CheckboxApi,
  type CheckboxCall,
  type CheckboxReceipt,
  type CheckboxShift,
} from './checkbox-api.js';
import type {
  CheckboxSellBody,
  CheckboxServiceBody,
} from './checkbox-receipt.js';
import {
  CHECKBOX_AUTO_CLOSE_MS,
  CheckboxFiscalProvider,
  CheckboxPendingError,
  openingCashReceiptId,
} from './checkbox.provider.js';

/**
 * An in-memory Checkbox of one register. Shifts and receipts settle on the
 * next read, like the real one does in the background.
 */
class FakeCheckbox implements CheckboxApi {
  shifts = new Map<string, CheckboxShift>();
  receipts = new Map<string, CheckboxReceipt>();
  sells: CheckboxSellBody[] = [];
  services: CheckboxServiceBody[] = [];
  opens: { id: string | null; autoCloseAt: Date }[] = [];
  closes = 0;
  /** What the next opens turn into. */
  openOutcome: 'open' | 'refuse' = 'open';
  /** What new receipts turn into. */
  receiptOutcome: 'done' | 'error' | 'stuck' = 'done';
  /** Methods whose next answer is lost after the work is done. */
  lose = new Set<keyof CheckboxApi>();
  /** Methods that fail with this error before doing anything. */
  fail = new Map<keyof CheckboxApi, Error>();
  private serial = 0;
  private time = 0;

  constructor(readonly clock: { now: number }) {}

  private answer<T>(method: keyof CheckboxApi, value: T): T {
    if (this.lose.delete(method)) throw new Error('socket hang up');
    return value;
  }

  private check(method: keyof CheckboxApi): void {
    const error = this.fail.get(method);
    if (error) throw error;
  }

  private active(): CheckboxShift | undefined {
    return [...this.shifts.values()].find((s) => s.status !== 'CLOSED');
  }

  private settle(shift: CheckboxShift): CheckboxShift {
    if (shift.status === 'CREATED') {
      if (this.openOutcome === 'refuse') {
        shift.status = 'CLOSED';
        shift.error = 'Key expired';
      } else {
        shift.status = 'OPENED';
        shift.openedAt = new Date(this.clock.now);
      }
    } else if (shift.status === 'CLOSING') {
      shift.status = 'CLOSED';
      shift.zReportFiscalCode = `Z-${shift.serial}`;
    }
    return { ...shift };
  }

  /** Checkbox closes the active shift by itself (auto-close). */
  autoClose(): void {
    const shift = this.active();
    if (!shift) throw new Error('no active shift');
    shift.status = 'CLOSED';
    shift.zReportFiscalCode = `Z-${shift.serial}`;
  }

  /** A shift left open by an earlier cash shift. */
  orphan(): CheckboxShift {
    const shift = this.newShift('orphan');
    shift.status = 'OPENED';
    shift.openedAt = new Date(this.clock.now);
    return shift;
  }

  private newShift(id: string): CheckboxShift {
    const shift: CheckboxShift = {
      id,
      serial: ++this.serial,
      status: 'CREATED',
      createdAt: new Date(this.clock.now + ++this.time),
      openedAt: null,
      zReportFiscalCode: null,
      error: null,
    };
    this.shifts.set(id, shift);
    return shift;
  }

  async currentShift(): Promise<CheckboxShift | null> {
    this.check('currentShift');
    const shift = this.active();
    return shift ? { ...shift } : null;
  }

  async getShift(_: CheckboxCall, id: string): Promise<CheckboxShift | null> {
    this.check('getShift');
    const shift = this.shifts.get(id);
    return shift ? this.settle(shift) : null;
  }

  async lastClosedShift(): Promise<CheckboxShift | null> {
    const closed = [...this.shifts.values()].filter(
      (s) => s.status === 'CLOSED' && s.openedAt,
    );
    return closed.length ? { ...closed[closed.length - 1] } : null;
  }

  async openShift(
    _: CheckboxCall,
    input: { id: string | null; autoCloseAt: Date },
  ): Promise<CheckboxShift> {
    this.check('openShift');
    if (this.active()) throw new Error('Shift already opened');
    if (input.id && this.shifts.has(input.id)) {
      throw new Error('Shift id already used');
    }
    this.opens.push(input);
    const shift = this.newShift(input.id ?? `cb-${this.serial + 1}`);
    return this.answer('openShift', { ...shift });
  }

  async closeShift(): Promise<CheckboxShift> {
    this.check('closeShift');
    const shift = this.active();
    if (!shift || shift.status !== 'OPENED') throw new Error('No open shift');
    this.closes++;
    shift.status = 'CLOSING';
    return this.answer('closeShift', { ...shift });
  }

  async getReceipt(
    _: CheckboxCall,
    id: string,
  ): Promise<CheckboxReceipt | null> {
    this.check('getReceipt');
    const receipt = this.receipts.get(id);
    if (!receipt) return null;
    if (receipt.status === 'CREATED' && this.receiptOutcome !== 'stuck') {
      if (this.receiptOutcome === 'error') {
        receipt.status = 'ERROR';
        receipt.error = 'Signature rejected';
      } else {
        receipt.status = 'DONE';
        receipt.fiscalCode = `FN-${id}`;
        receipt.taxUrl = `https://tax.example/${id}`;
      }
    }
    return { ...receipt };
  }

  private create(id: string): CheckboxReceipt {
    const shift = this.active();
    if (!shift || shift.status !== 'OPENED') throw new Error('Shift not open');
    if (this.receipts.has(id)) throw new Error('Receipt id already used');
    const receipt: CheckboxReceipt = {
      id,
      status: 'CREATED',
      fiscalCode: null,
      taxUrl: null,
      error: null,
    };
    this.receipts.set(id, receipt);
    return { ...receipt };
  }

  async createSellReceipt(
    _: CheckboxCall,
    body: CheckboxSellBody,
  ): Promise<CheckboxReceipt> {
    this.check('createSellReceipt');
    const receipt = this.create(body.id);
    this.sells.push(body);
    return this.answer('createSellReceipt', receipt);
  }

  async createServiceReceipt(
    _: CheckboxCall,
    body: CheckboxServiceBody,
  ): Promise<CheckboxReceipt> {
    this.check('createServiceReceipt');
    const receipt = this.create(body.id);
    this.services.push(body);
    return this.answer('createServiceReceipt', receipt);
  }
}

const STORE = '0193f1a0-0000-7000-8000-0000000000aa';

function setup() {
  const clock = { now: Date.parse('2026-12-13T10:00:00Z') };
  const checkbox = new FakeCheckbox(clock);
  const provider = new CheckboxFiscalProvider(checkbox, {
    registers: new Set([STORE, 'online']),
    taxCodes: [],
    budgetMs: 5_000,
    pollMs: 500,
    now: () => clock.now,
    sleep: async (ms) => {
      clock.now += ms;
    },
  });
  return { clock, checkbox, provider };
}

const base = {
  register: 'counter' as const,
  locationId: STORE,
  shiftId: 'cash-shift-1',
  cashier: { id: 'u1', name: 'Anna' },
  occurredAt: new Date('2026-12-13T10:00:00Z'),
  currency: 'UAH',
};

const shiftOpen = (openingCash = 0n): FiscalDocumentInput => ({
  ...base,
  kind: 'shift_open',
  documentId: 'doc-open',
  openingCash,
});

const shiftClose: FiscalDocumentInput = {
  ...base,
  kind: 'shift_close',
  documentId: 'doc-close',
};

const sale = (documentId = 'doc-sale'): FiscalReceipt => ({
  ...base,
  kind: 'sale',
  documentId,
  method: 'cash',
  amount: 10000n,
  cashRounding: 0n,
  cashRoundingStep: null,
  orderNumber: 'R1',
  lines: [
    { kind: 'item', name: 'Троянда', sku: 'R', quantity: 3, amount: 10000n },
  ],
  relatedProviderRef: null,
  paymentProvider: null,
  paymentRef: null,
});

describe('CheckboxFiscalProvider', () => {
  it('supports only the cash rounding steps 10 and 50', () => {
    const { provider } = setup();
    expect(provider.supportsCashRoundingStep(10)).toBe(true);
    expect(provider.supportsCashRoundingStep(50)).toBe(true);
    expect(provider.supportsCashRoundingStep(25)).toBe(false);
    expect(provider.supportsCashRoundingStep(100)).toBe(false);
  });

  it('covers only the configured registers', () => {
    const { provider } = setup();
    expect(provider.covers({ register: 'counter', locationId: STORE })).toBe(
      true,
    );
    expect(provider.covers({ register: 'counter', locationId: 'other' })).toBe(
      false,
    );
    expect(provider.covers({ register: 'online', locationId: null })).toBe(
      true,
    );
  });

  it('waits with a transient error for a register no longer configured', async () => {
    const { provider } = setup();
    const error = await provider
      .register({ ...shiftClose, locationId: 'other' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PermanentFiscalError);
  });

  describe('shift_open', () => {
    it('opens a shift with the document id and an auto-close time', async () => {
      const { provider, checkbox, clock } = setup();
      const start = clock.now;
      expect(await provider.register(shiftOpen())).toEqual({
        fiscalNumber: '1',
        providerRef: 'doc-open',
        receiptUrl: null,
      });
      expect(checkbox.opens).toEqual([
        {
          id: 'doc-open',
          autoCloseAt: new Date(start + CHECKBOX_AUTO_CLOSE_MS),
        },
      ]);
      expect(checkbox.shifts.get('doc-open')?.status).toBe('OPENED');
      expect(checkbox.services).toEqual([]);
    });

    it('puts the opening cash in with a service receipt of a derived id', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen(50000n));
      expect(checkbox.services).toEqual([
        {
          id: openingCashReceiptId('doc-open'),
          payment: { type: 'CASH', value: 50000 },
        },
      ]);
      expect(openingCashReceiptId('doc-open')).toMatch(/^[0-9a-f-]{36}$/);
      expect(openingCashReceiptId('doc-open')).not.toBe(
        openingCashReceiptId('doc-other'),
      );
    });

    it('finds its shift and its cash in again after lost answers', async () => {
      const { provider, checkbox } = setup();
      checkbox.lose.add('openShift');
      await expect(provider.register(shiftOpen(500n))).rejects.toThrow(
        'socket hang up',
      );
      checkbox.lose.add('createServiceReceipt');
      await expect(provider.register(shiftOpen(500n))).rejects.toThrow(
        'socket hang up',
      );
      const registration = await provider.register(shiftOpen(500n));
      expect(registration.providerRef).toBe('doc-open');
      expect(checkbox.opens).toHaveLength(1);
      expect(checkbox.services).toHaveLength(1);
    });

    it('closes a shift left open at the register first', async () => {
      const { provider, checkbox } = setup();
      const orphan = checkbox.orphan();
      await provider.register(shiftOpen());
      expect(checkbox.shifts.get(orphan.id)).toMatchObject({
        status: 'CLOSED',
        zReportFiscalCode: `Z-${orphan.serial}`,
      });
      expect(checkbox.shifts.get('doc-open')?.status).toBe('OPENED');
    });

    it('keeps a refused open transient and tries again with a new id', async () => {
      const { provider, checkbox } = setup();
      checkbox.openOutcome = 'refuse';
      const error = await provider
        .register(shiftOpen())
        .catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(PermanentFiscalError);
      expect((error as Error).message).toMatch(/could not open.*Key expired/);

      checkbox.openOutcome = 'open';
      checkbox.lose.add('openShift');
      await expect(provider.register(shiftOpen())).rejects.toThrow(
        'socket hang up',
      );
      const registration = await provider.register(shiftOpen());
      // The second try got a Checkbox id and is found again after its lost answer.
      expect(checkbox.opens.map((o) => o.id)).toEqual(['doc-open', null]);
      expect(registration.providerRef).not.toBe('doc-open');
      expect(checkbox.shifts.get(registration.providerRef)?.status).toBe(
        'OPENED',
      );
    });

    it('accepts its shift closed by Checkbox since the lost answer', async () => {
      const { provider, checkbox } = setup();
      checkbox.lose.add('openShift');
      await expect(provider.register(shiftOpen())).rejects.toThrow();
      await checkbox.getShift({ register: STORE, deadline: 0 }, 'doc-open');
      checkbox.autoClose();
      expect((await provider.register(shiftOpen())).providerRef).toBe(
        'doc-open',
      );
      expect(checkbox.opens).toHaveLength(1);
    });
  });

  describe('receipts', () => {
    it('registers a sale with the document id as the Checkbox id', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      expect(await provider.register(sale())).toEqual({
        fiscalNumber: 'FN-doc-sale',
        providerRef: 'doc-sale',
        receiptUrl: 'https://tax.example/doc-sale',
      });
      expect(checkbox.sells).toHaveLength(1);
      expect(checkbox.sells[0]).toMatchObject({
        id: 'doc-sale',
        cashier_name: 'Anna',
      });
    });

    it('never creates a receipt twice after a lost answer', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.lose.add('createSellReceipt');
      await expect(provider.register(sale())).rejects.toThrow('socket hang up');
      expect((await provider.register(sale())).fiscalNumber).toBe(
        'FN-doc-sale',
      );
      expect(checkbox.sells).toHaveLength(1);
    });

    it('opens a continuation shift after Checkbox closed the shift', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.autoClose();
      await provider.register(sale());
      expect(checkbox.opens.map((o) => o.id)).toEqual(['doc-open', null]);
      expect(checkbox.shifts.get('doc-open')?.status).toBe('CLOSED');
    });

    it('sends cash out as a negative service receipt', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      await provider.register({
        ...base,
        kind: 'cash_out',
        documentId: 'doc-out',
        amount: 700n,
      });
      expect(checkbox.services).toEqual([
        { id: 'doc-out', payment: { type: 'CASH', value: -700 } },
      ]);
    });

    it('fails a receipt Checkbox could not fiscalize', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.receiptOutcome = 'error';
      await expect(provider.register(sale())).rejects.toThrow(
        new PermanentFiscalError(
          'Checkbox could not fiscalize the receipt: Signature rejected',
        ),
      );
    });

    it('fails a receipt Checkbox refuses as invalid', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.fail.set(
        'createSellReceipt',
        new CheckboxRejectedError('goods.0.good.price: must be > 0'),
      );
      const error = await provider.register(sale()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PermanentFiscalError);
      expect((error as Error).message).toBe(
        'Checkbox refused the receipt: goods.0.good.price: must be > 0',
      );
    });

    it('keeps other errors transient', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.fail.set(
        'createSellReceipt',
        new Error('Checkbox answered 502'),
      );
      const error = await provider.register(sale()).catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(PermanentFiscalError);
    });

    it('gives up with a pending error when Checkbox takes too long', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.receiptOutcome = 'stuck';
      await expect(provider.register(sale())).rejects.toBeInstanceOf(
        CheckboxPendingError,
      );
      checkbox.receiptOutcome = 'done';
      expect((await provider.register(sale())).providerRef).toBe('doc-sale');
      expect(checkbox.sells).toHaveLength(1);
    });
  });

  describe('shift_close', () => {
    it('closes the active shift with its Z-report', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      expect(await provider.register(shiftClose)).toEqual({
        fiscalNumber: 'Z-1',
        providerRef: 'doc-open',
        receiptUrl: null,
      });
      expect(checkbox.closes).toBe(1);
    });

    it('answers with the last closed shift after a lost answer', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.lose.add('closeShift');
      await expect(provider.register(shiftClose)).rejects.toThrow();
      expect((await provider.register(shiftClose)).fiscalNumber).toBe('Z-1');
      expect(checkbox.closes).toBe(1);
    });

    it('closes a continuation shift', async () => {
      const { provider, checkbox } = setup();
      await provider.register(shiftOpen());
      checkbox.autoClose();
      await provider.register(sale());
      expect((await provider.register(shiftClose)).fiscalNumber).toBe('Z-2');
    });

    it('fails when nothing was ever opened at the register', async () => {
      const { provider } = setup();
      await expect(provider.register(shiftClose)).rejects.toBeInstanceOf(
        PermanentFiscalError,
      );
    });
  });
});
