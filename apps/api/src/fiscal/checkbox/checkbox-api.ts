import type {
  CheckboxSellBody,
  CheckboxServiceBody,
} from './checkbox-receipt.js';

/**
 * What `CheckboxFiscalProvider` needs from the Checkbox HTTP API (FSC-03).
 * `CheckboxClient` implements it over HTTP; tests use a fake.
 *
 * Every method acts for one register: it signs in as that register's cashier
 * (and sends its licence key where Checkbox asks for it) and gives up at the
 * call's deadline.
 *
 * Errors: `CheckboxRejectedError` when Checkbox refuses a request as invalid
 * (`422`); any other error (network, timeout, `5xx`, `429`, wrong
 * credentials) is a plain `Error`. Messages carry no tokens, keys, passwords
 * or personal data.
 */
export interface CheckboxApi {
  /** The cashier's active shift (any status but `CLOSED`), or null. */
  currentShift(call: CheckboxCall): Promise<CheckboxShift | null>;
  /** A shift by its id; null when Checkbox does not know it. */
  getShift(call: CheckboxCall, id: string): Promise<CheckboxShift | null>;
  /**
   * The cashier's latest `CLOSED` shift that had been opened (a refused open
   * does not count), or null.
   */
  lastClosedShift(call: CheckboxCall): Promise<CheckboxShift | null>;
  /**
   * Opens a shift (`POST /api/v1/shifts`); it comes back `CREATED` and turns
   * `OPENED` (or `CLOSED`: refused) in the background. `id` null lets
   * Checkbox choose the id.
   */
  openShift(
    call: CheckboxCall,
    input: { id: string | null; autoCloseAt: Date },
  ): Promise<CheckboxShift>;
  /**
   * Closes the cashier's active shift with a Z-report
   * (`POST /api/v1/shifts/close`); it comes back `CLOSING` and turns
   * `CLOSED` in the background.
   */
  closeShift(call: CheckboxCall): Promise<CheckboxShift>;
  /**
   * A receipt by its id; null when Checkbox does not know it. While Checkbox
   * is still creating it (`429`) it is returned as `CREATED`.
   */
  getReceipt(call: CheckboxCall, id: string): Promise<CheckboxReceipt | null>;
  /** `POST /api/v1/receipts/sell`; `CheckboxRejectedError` on `422`. */
  createSellReceipt(
    call: CheckboxCall,
    body: CheckboxSellBody,
  ): Promise<CheckboxReceipt>;
  /** `POST /api/v1/receipts/service`; `CheckboxRejectedError` on `422`. */
  createServiceReceipt(
    call: CheckboxCall,
    body: CheckboxServiceBody,
  ): Promise<CheckboxReceipt>;
}

/** One provider call: the register it acts for and when it gives up. */
export interface CheckboxCall {
  /** Key in `CHECKBOX_REGISTERS`: a store's location id, or `online`. */
  register: string;
  /** Epoch milliseconds; requests are aborted at this time. */
  deadline: number;
}

export type CheckboxShiftStatus =
  'CREATED' | 'OPENING' | 'OPENED' | 'CLOSING' | 'CLOSED';

export interface CheckboxShift {
  id: string;
  /** The shift's number at the register. */
  serial: number;
  status: CheckboxShiftStatus;
  createdAt: Date;
  /** Null until the shift is `OPENED`; stays null when the open was refused. */
  openedAt: Date | null;
  /** `z_report.fiscal_code`; set once the shift is `CLOSED` after a close. */
  zReportFiscalCode: string | null;
  /** Why the open or the close failed (`response_error_message`), if it did. */
  error: string | null;
}

export type CheckboxReceiptStatus =
  'CREATED' | 'DONE' | 'ERROR' | 'CANCELLATION' | 'CANCELLED';

export interface CheckboxReceipt {
  id: string;
  status: CheckboxReceiptStatus;
  /** Set once `DONE`. */
  fiscalCode: string | null;
  /** The tax service's page of the receipt (`tax_url`). */
  taxUrl: string | null;
  /** Why the receipt is in `ERROR` (`transaction.response_error_message`). */
  error: string | null;
}

/** Checkbox refused the request as invalid (`422`); repeating it cannot help. */
export class CheckboxRejectedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CheckboxRejectedError';
  }
}
