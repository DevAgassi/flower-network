import { Logger } from '@nestjs/common';
import { v5 as uuidv5 } from 'uuid';
import { CHECKBOX_ONLINE_KEY } from '../../config/env.schema.js';
import {
  PermanentFiscalError,
  type FiscalDocumentInput,
  type FiscalProvider,
  type FiscalRegisterRef,
  type FiscalRegistration,
  type FiscalShiftOpen,
} from '../fiscal-provider.js';
import {
  CheckboxRejectedError,
  type CheckboxApi,
  type CheckboxCall,
  type CheckboxReceipt,
  type CheckboxShift,
} from './checkbox-api.js';
import {
  roundingModeOf,
  serviceBody,
  toCheckboxSellBody,
  toCheckboxServiceBody,
  type CheckboxTaxCode,
} from './checkbox-receipt.js';

/** Key of a register in `CHECKBOX_REGISTERS`: the store id, or `online`. */
export function checkboxRegisterKey(ref: FiscalRegisterRef): string {
  return ref.register === 'online' ? CHECKBOX_ONLINE_KEY : ref.locationId;
}

/**
 * Checkbox closes every shift by itself this long after it was opened, so a
 * till left open never passes the legal 24 hours of a PRRO shift.
 */
export const CHECKBOX_AUTO_CLOSE_MS = (23 * 60 + 30) * 60 * 1000;

/** Namespace of the ids derived from a document id (the opening cash in). */
const DERIVED_ID_NAMESPACE = '6f1d2c4e-8b0a-4c39-9e57-3a2f1b7d5c90';

/** Checkbox id of the cash-in receipt of a `shift_open` with opening cash. */
export function openingCashReceiptId(documentId: string): string {
  return uuidv5(`${documentId}:opening-cash`, DERIVED_ID_NAMESPACE);
}

/** Checkbox has not finished yet; the registrar retries and finds the object by its id. */
export class CheckboxPendingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckboxPendingError';
  }
}

export interface CheckboxProviderOptions {
  /** Keys of `CHECKBOX_REGISTERS`: store ids and `online`. */
  registers: ReadonlySet<string>;
  /** `CHECKBOX_TAX_CODES`; empty for a non-VAT payer. */
  taxCodes: readonly CheckboxTaxCode[];
  /** Time one `register` call may take (the contract says 10 s). */
  budgetMs?: number;
  /** Pause between two status reads. */
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const MAX_REASON_LENGTH = 300;

/** Checkbox's reason, cut to a length that fits `last_error`. */
function reason(text: string | null): string {
  if (!text) return 'no reason given';
  return text.length > MAX_REASON_LENGTH
    ? `${text.slice(0, MAX_REASON_LENGTH)}…`
    : text;
}

/**
 * The Checkbox PRRO (FSC-03). One Checkbox register (licence key and its own
 * cashier) per store's counter and one for the online register.
 *
 * Every step is idempotent, so a lost answer is repaired by the next
 * attempt of the registrar:
 * - a receipt's Checkbox id is the document id (the opening cash in: an id
 *   derived from it); it is looked up first and created only when missing;
 * - a `shift_open` opens a shift with the document id, and finds it again by
 *   that id;
 * - a `shift_close` closes whatever shift is active, or answers with the last
 *   closed one when none is (closed already, or closed by Checkbox).
 *
 * The Checkbox shift follows the register, not exactly our shift: Checkbox
 * closes a shift after `CHECKBOX_AUTO_CLOSE_MS`, and the next receipt opens a
 * continuation shift. This is safe because the registrar sends a register's
 * documents one at a time in order: a receipt never lands in another cash
 * shift's Checkbox shift.
 *
 * Checkbox signs and delivers shifts and receipts in the background; the
 * provider polls until they settle, and throws `CheckboxPendingError`
 * (transient) when its budget runs out first.
 *
 * Only a receipt Checkbox refuses (`422`, or `ERROR` / `CANCELLED`) is a
 * `PermanentFiscalError`. A shift Checkbox fails to open or close is
 * transient: shifts are the register's state, and the queue must wait until
 * they work again.
 */
export class CheckboxFiscalProvider implements FiscalProvider {
  readonly name = 'checkbox';
  private readonly logger = new Logger(CheckboxFiscalProvider.name);
  private readonly budgetMs: number;
  private readonly pollMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly api: CheckboxApi,
    private readonly options: CheckboxProviderOptions,
  ) {
    this.budgetMs = options.budgetMs ?? 9_000;
    this.pollMs = options.pollMs ?? 500;
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  covers(ref: FiscalRegisterRef): boolean {
    return this.options.registers.has(checkboxRegisterKey(ref));
  }

  /** Checkbox has the rounding modes ROUND_10 and ROUND_50 only. */
  supportsCashRoundingStep(step: number): boolean {
    return roundingModeOf(step) !== null;
  }

  async register(document: FiscalDocumentInput): Promise<FiscalRegistration> {
    const register = checkboxRegisterKey(document);
    if (!this.options.registers.has(register)) {
      // Transient: the register was removed from the configuration after the
      // document was recorded; the queue waits until it is back.
      throw new Error(`No Checkbox register is configured for ${register}`);
    }
    const call: CheckboxCall = {
      register,
      deadline: this.now() + this.budgetMs,
    };
    switch (document.kind) {
      case 'shift_open':
        return this.openShift(call, document);
      case 'shift_close':
        return this.closeShift(call);
      case 'cash_in':
      case 'cash_out':
        return this.receipt(call, document.documentId, () =>
          this.api.createServiceReceipt(call, toCheckboxServiceBody(document)),
        );
      case 'sale':
      case 'return':
        return this.receipt(call, document.documentId, () =>
          this.api.createSellReceipt(
            call,
            toCheckboxSellBody(document, { taxCodes: this.options.taxCodes }),
          ),
        );
    }
  }

  /**
   * `shift_open`: our own shift (id = the document id) is open at Checkbox,
   * and the opening cash is put in with a service receipt.
   */
  private async openShift(
    call: CheckboxCall,
    document: FiscalShiftOpen,
  ): Promise<FiscalRegistration> {
    const shift = await this.openOwnShift(call, document.documentId);
    if (document.openingCash > 0n) {
      const id = openingCashReceiptId(document.documentId);
      await this.receipt(call, id, () =>
        this.api.createServiceReceipt(
          call,
          serviceBody(id, document.openingCash),
        ),
      );
    }
    // A shift open has no fiscal code of its own: the shift's number stands
    // for it, the Checkbox shift id is the reference.
    return {
      fiscalNumber: String(shift.serial),
      providerRef: shift.id,
      receiptUrl: null,
    };
  }

  private async openOwnShift(
    call: CheckboxCall,
    ownId: string,
  ): Promise<CheckboxShift> {
    const own = await this.api.getShift(call, ownId);
    // Opened by an earlier attempt whose answer was lost.
    if (own && own.status !== 'CLOSED') return this.waitOpened(call, own);
    // Opened earlier and closed by Checkbox since: done; the next receipt
    // opens a continuation shift.
    if (own && own.openedAt) return own;

    // `own` is null (never created) or refused. A refused id cannot be used
    // again, so the next try lets Checkbox choose the id; a shift created
    // after the refusal is that try.
    const current = await this.api.currentShift(call);
    if (current) {
      if (own && current.createdAt > own.createdAt) {
        return this.waitOpened(call, current);
      }
      await this.closeOrphan(call, current);
    }
    const created = await this.api.openShift(call, {
      id: own ? null : ownId,
      autoCloseAt: new Date(this.now() + CHECKBOX_AUTO_CLOSE_MS),
    });
    return this.waitOpened(call, created);
  }

  /**
   * A shift still active at the register when our next shift opens: the
   * close of the shift it belonged to failed. It gets its own Z-report.
   */
  private async closeOrphan(
    call: CheckboxCall,
    shift: CheckboxShift,
  ): Promise<void> {
    this.logger.warn(
      `Closing Checkbox shift ${shift.serial} left open at register ${call.register}`,
    );
    await this.closeActive(call, shift);
  }

  /** `shift_close`: the Z-report of the register's active shift. */
  private async closeShift(call: CheckboxCall): Promise<FiscalRegistration> {
    const current = await this.api.currentShift(call);
    const closed = current
      ? await this.closeActive(call, current)
      : await this.api.lastClosedShift(call);
    if (!closed) {
      // Nothing was ever opened at the register (or every open was refused):
      // there is no Z-report to give, and waiting cannot produce one.
      throw new PermanentFiscalError(
        'No shift to close at the Checkbox register',
      );
    }
    if (!closed.zReportFiscalCode) {
      throw new CheckboxPendingError(
        `Z-report of Checkbox shift ${closed.serial} has no fiscal code yet`,
      );
    }
    return {
      fiscalNumber: closed.zReportFiscalCode,
      providerRef: closed.id,
      receiptUrl: null,
    };
  }

  /**
   * Closes an active shift and waits until it is `CLOSED`. A shift still
   * opening is waited for first (Checkbox cannot close it yet); a refused
   * one is already closed and has no Z-report: the last closed shift with
   * one stands for it.
   */
  private async closeActive(
    call: CheckboxCall,
    shift: CheckboxShift,
  ): Promise<CheckboxShift | null> {
    let active = shift;
    if (active.status === 'CREATED' || active.status === 'OPENING') {
      active = await this.waitShift(
        call,
        active,
        (s) => s.status === 'OPENED' || s.status === 'CLOSED',
        'opening',
      );
      if (active.status === 'CLOSED' && !active.openedAt) {
        return this.api.lastClosedShift(call);
      }
    }
    if (active.status === 'OPENED') {
      active = await this.api.closeShift(call);
    }
    return this.waitShift(
      call,
      active,
      (s) => s.status === 'CLOSED',
      'closing',
    );
  }

  /**
   * A register's receipt: found by its id, or created in the active shift
   * (opened when there is none), then followed until Checkbox settles it.
   */
  private async receipt(
    call: CheckboxCall,
    id: string,
    create: () => Promise<CheckboxReceipt>,
  ): Promise<FiscalRegistration> {
    let receipt = await this.api.getReceipt(call, id);
    if (!receipt) {
      await this.ensureShift(call);
      try {
        receipt = await create();
      } catch (error) {
        if (error instanceof CheckboxRejectedError) {
          throw new PermanentFiscalError(
            `Checkbox refused the receipt: ${reason(error.message)}`,
            { cause: error },
          );
        }
        throw error;
      }
    }
    for (;;) {
      if (receipt) {
        switch (receipt.status) {
          case 'DONE':
            // Fiscalized; the code can lag a read behind the status.
            if (receipt.fiscalCode) {
              return {
                fiscalNumber: receipt.fiscalCode,
                providerRef: receipt.id,
                receiptUrl: receipt.taxUrl,
              };
            }
            break;
          case 'ERROR':
            throw new PermanentFiscalError(
              `Checkbox could not fiscalize the receipt: ${reason(receipt.error)}`,
            );
          case 'CANCELLATION':
          case 'CANCELLED':
            throw new PermanentFiscalError(
              'The receipt was cancelled at Checkbox',
            );
          case 'CREATED':
            break;
        }
      }
      await this.pause(call, 'The receipt');
      receipt = await this.api.getReceipt(call, id);
    }
  }

  /** The register has an `OPENED` shift: the active one, or a new one. */
  private async ensureShift(call: CheckboxCall): Promise<void> {
    for (;;) {
      const current = await this.api.currentShift(call);
      if (!current) {
        const created = await this.api.openShift(call, {
          id: null,
          autoCloseAt: new Date(this.now() + CHECKBOX_AUTO_CLOSE_MS),
        });
        await this.waitOpened(call, created);
        return;
      }
      if (current.status === 'OPENED') return;
      if (current.status === 'CLOSING' || current.status === 'CLOSED') {
        // Being closed by Checkbox (auto-close): wait, then open the next.
        await this.waitShift(
          call,
          current,
          (s) => s.status === 'CLOSED',
          'closing',
        );
        continue;
      }
      await this.waitOpened(call, current);
      return;
    }
  }

  /** Waits until a shift is `OPENED`; a refused open is a transient error. */
  private async waitOpened(
    call: CheckboxCall,
    shift: CheckboxShift,
  ): Promise<CheckboxShift> {
    const settled = await this.waitShift(
      call,
      shift,
      (s) => s.status !== 'CREATED' && s.status !== 'OPENING',
      'opening',
    );
    if (settled.status === 'OPENED') return settled;
    if (!settled.openedAt) {
      throw new Error(
        `Checkbox could not open shift ${settled.serial}: ${reason(settled.error)}`,
      );
    }
    // Opened and already closing or closed (Checkbox closed it at once):
    // the shift exists; a receipt opens a continuation shift.
    return settled;
  }

  /** Reads a shift until `done`, within the call's budget. */
  private async waitShift(
    call: CheckboxCall,
    shift: CheckboxShift,
    done: (shift: CheckboxShift) => boolean,
    what: 'opening' | 'closing',
  ): Promise<CheckboxShift> {
    let current = shift;
    while (!done(current)) {
      await this.pause(call, `Checkbox shift ${current.serial} (${what})`);
      const next = await this.api.getShift(call, current.id);
      if (!next) {
        throw new Error(`Checkbox lost shift ${current.serial} while ${what}`);
      }
      current = next;
    }
    return current;
  }

  /** Waits before the next read, or gives up when the budget would run out. */
  private async pause(call: CheckboxCall, subject: string): Promise<void> {
    if (this.now() + this.pollMs >= call.deadline) {
      throw new CheckboxPendingError(
        `${subject} is still processing at Checkbox`,
      );
    }
    await this.sleep(this.pollMs);
  }
}
