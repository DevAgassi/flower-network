import type { CheckboxRegisterConfig } from '../../config/env.schema.js';
import {
  CheckboxRejectedError,
  type CheckboxApi,
  type CheckboxCall,
  type CheckboxReceipt,
  type CheckboxReceiptStatus,
  type CheckboxShift,
  type CheckboxShiftStatus,
} from './checkbox-api.js';
import type {
  CheckboxSellBody,
  CheckboxServiceBody,
} from './checkbox-receipt.js';

export interface CheckboxClientOptions {
  /** `CHECKBOX_API_URL`, no trailing slash. */
  baseUrl: string;
  /** `CHECKBOX_REGISTERS`: credentials by register key. */
  registers: Record<string, CheckboxRegisterConfig>;
  /** Replaceable in tests. */
  fetch?: typeof fetch;
  /** Epoch milliseconds; replaceable in tests. */
  now?: () => number;
}

/** Longest part of an answer's message that goes into an error. */
const MAX_MESSAGE = 200;

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string>;
  /** Statuses the caller maps itself instead of failing on them. */
  accept?: readonly number[];
}

interface Answer {
  status: number;
  json: unknown;
}

/**
 * The Checkbox HTTP API (FSC-03), one cashier per register: signs in with the
 * register's PIN code or login (token kept in memory, renewed once when
 * Checkbox refuses it), sends the register's licence key, and gives up at the
 * call's deadline.
 *
 * Error messages name the method, the path template and Checkbox's message;
 * they never carry the token, the licence key, the PIN, the login, the
 * password or a request body (the receipts hold personal data).
 */
export class CheckboxClient implements CheckboxApi {
  private readonly baseUrl: string;
  private readonly registers: Record<string, CheckboxRegisterConfig>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  /** A pending or settled sign-in per register: parallel calls sign in once. */
  private readonly tokens = new Map<string, Promise<string>>();

  constructor(options: CheckboxClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.registers = options.registers;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  async currentShift(call: CheckboxCall): Promise<CheckboxShift | null> {
    const answer = await this.request(call, 'GET', '/api/v1/cashier/shift', {
      accept: [404],
    });
    if (answer.status === 404 || !isRecord(answer.json)) return null;
    const shift = toShift(answer.json);
    return shift.status === 'CLOSED' ? null : shift;
  }

  async getShift(
    call: CheckboxCall,
    id: string,
  ): Promise<CheckboxShift | null> {
    const answer = await this.request(
      call,
      'GET',
      '/api/v1/shifts/{id}',
      { accept: [404] },
      `/api/v1/shifts/${encodeURIComponent(id)}`,
    );
    if (answer.status === 404 || !isRecord(answer.json)) return null;
    return toShift(answer.json);
  }

  async lastClosedShift(call: CheckboxCall): Promise<CheckboxShift | null> {
    const answer = await this.request(call, 'GET', '/api/v1/shifts', {
      query: { statuses: 'CLOSED', desc: 'true', limit: '10' },
    });
    const results =
      isRecord(answer.json) && Array.isArray(answer.json.results)
        ? answer.json.results
        : [];
    for (const item of results) {
      if (!isRecord(item)) continue;
      const shift = toShift(item);
      if (shift.openedAt) return shift;
    }
    return null;
  }

  async openShift(
    call: CheckboxCall,
    input: { id: string | null; autoCloseAt: Date },
  ): Promise<CheckboxShift> {
    const body: Record<string, string> = {
      auto_close_at: input.autoCloseAt.toISOString(),
    };
    if (input.id) body.id = input.id;
    const answer = await this.request(call, 'POST', '/api/v1/shifts', { body });
    return toShift(asRecord(answer.json));
  }

  async closeShift(call: CheckboxCall): Promise<CheckboxShift> {
    const answer = await this.request(call, 'POST', '/api/v1/shifts/close', {
      body: {},
    });
    return toShift(asRecord(answer.json));
  }

  async getReceipt(
    call: CheckboxCall,
    id: string,
  ): Promise<CheckboxReceipt | null> {
    const answer = await this.request(
      call,
      'GET',
      '/api/v1/receipts/{id}',
      { accept: [404, 429] },
      `/api/v1/receipts/${encodeURIComponent(id)}`,
    );
    if (answer.status === 404) return null;
    // Checkbox is still creating the receipt.
    if (answer.status === 429) {
      return {
        id,
        status: 'CREATED',
        fiscalCode: null,
        taxUrl: null,
        error: null,
      };
    }
    return toReceipt(asRecord(answer.json));
  }

  async createSellReceipt(
    call: CheckboxCall,
    body: CheckboxSellBody,
  ): Promise<CheckboxReceipt> {
    return this.createReceipt(call, '/api/v1/receipts/sell', body);
  }

  async createServiceReceipt(
    call: CheckboxCall,
    body: CheckboxServiceBody,
  ): Promise<CheckboxReceipt> {
    return this.createReceipt(call, '/api/v1/receipts/service', body);
  }

  private async createReceipt(
    call: CheckboxCall,
    path: string,
    body: unknown,
  ): Promise<CheckboxReceipt> {
    const answer = await this.request(call, 'POST', path, {
      body,
      accept: [422],
    });
    if (answer.status === 422) {
      throw new CheckboxRejectedError(
        `Checkbox rejected POST ${path}: ${describe(answer.json) || 'invalid receipt'}`,
      );
    }
    return toReceipt(asRecord(answer.json));
  }

  /**
   * One authenticated request. `template` names the path in messages (no ids);
   * `actualPath` is what is sent when it differs.
   */
  private async request(
    call: CheckboxCall,
    method: 'GET' | 'POST',
    template: string,
    options: RequestOptions = {},
    actualPath: string = template,
  ): Promise<Answer> {
    const config = this.configOf(call.register);
    for (let attempt = 0; ; attempt++) {
      const pending = this.signedIn(call, config);
      const token = await pending;
      const answer = await this.send(call, config, method, actualPath, {
        ...options,
        token,
      });
      if (answer.status === 401 || answer.status === 403) {
        // The token may have expired: sign in again, once.
        if (this.tokens.get(call.register) === pending) {
          this.tokens.delete(call.register);
        }
        if (attempt === 0) continue;
      }
      if (
        (answer.status >= 200 && answer.status < 300) ||
        options.accept?.includes(answer.status)
      ) {
        return answer;
      }
      throw new Error(
        `Checkbox answered ${answer.status} to ${method} ${template}: ${describe(answer.json)}`,
      );
    }
  }

  private configOf(register: string): CheckboxRegisterConfig {
    const config = this.registers[register];
    if (!config) {
      throw new Error(`Checkbox register ${register} is not configured`);
    }
    return config;
  }

  private signedIn(
    call: CheckboxCall,
    config: CheckboxRegisterConfig,
  ): Promise<string> {
    let pending = this.tokens.get(call.register);
    if (!pending) {
      pending = this.signIn(call, config);
      this.tokens.set(call.register, pending);
      // A failed sign-in is not kept: the next call tries again.
      const failed = pending;
      failed.catch(() => {
        if (this.tokens.get(call.register) === failed) {
          this.tokens.delete(call.register);
        }
      });
    }
    return pending;
  }

  private async signIn(
    call: CheckboxCall,
    config: CheckboxRegisterConfig,
  ): Promise<string> {
    const pin = 'pinCode' in config;
    const path = pin
      ? '/api/v1/cashier/signinPinCode'
      : '/api/v1/cashier/signin';
    const body = pin
      ? { pin_code: config.pinCode }
      : { login: config.login, password: config.password };
    const answer = await this.send(call, config, 'POST', path, { body });
    if (answer.status === 401 || answer.status === 403) {
      throw new Error(
        `Checkbox refused the cashier credentials of register ${call.register}`,
      );
    }
    if (answer.status < 200 || answer.status >= 300) {
      throw new Error(
        `Checkbox answered ${answer.status} to POST ${path}: ${describe(answer.json)}`,
      );
    }
    const token = isRecord(answer.json) ? answer.json.access_token : undefined;
    if (typeof token !== 'string' || !token) {
      throw new Error(`Checkbox sent no token to POST ${path}`);
    }
    return token;
  }

  private async send(
    call: CheckboxCall,
    config: CheckboxRegisterConfig,
    method: 'GET' | 'POST',
    path: string,
    options: RequestOptions & { token?: string },
  ): Promise<Answer> {
    const headers: Record<string, string> = {
      'X-Client-Name': 'flower-network',
      'X-Client-Version': '1',
      'X-License-Key': config.licenseKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const query = options.query
      ? `?${new URLSearchParams(options.query).toString()}`
      : '';
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}${query}`, {
        method,
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(Math.max(0, call.deadline - this.now())),
      });
      const text = await response.text();
      return { status: response.status, json: parseJson(text) };
    } catch (error) {
      throw transportError(error);
    }
  }
}

/** Fetch failures as messages without URLs, headers or bodies. */
function transportError(error: unknown): Error {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new Error('Checkbox did not answer in time');
  }
  const cause = error instanceof Error ? error.cause : undefined;
  const code =
    isRecord(cause) && typeof cause.code === 'string' ? cause.code : '';
  return new Error(
    `Checkbox is unreachable: ${/^[A-Z0-9_]{1,40}$/.test(code) ? code : 'unknown error'}`,
  );
}

function parseJson(text: string): unknown {
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('Checkbox sent an unexpected answer');
  return value;
}

/**
 * Checkbox's message of an error answer: `message` and the validation
 * `detail` as `loc: msg` (never the `input` or `ctx` it echoes), cut short.
 */
function describe(json: unknown): string {
  if (!isRecord(json)) return 'no message';
  const parts: string[] = [];
  if (typeof json.message === 'string' && json.message) {
    parts.push(json.message);
  }
  if (Array.isArray(json.detail)) {
    for (const item of json.detail) {
      if (!isRecord(item) || typeof item.msg !== 'string') continue;
      const loc = Array.isArray(item.loc)
        ? item.loc.filter((p) => typeof p === 'string' || typeof p === 'number')
        : [];
      parts.push(loc.length ? `${loc.join('.')}: ${item.msg}` : item.msg);
    }
  }
  const text = parts.join('; ');
  return text ? text.slice(0, MAX_MESSAGE) : 'no message';
}

const SHIFT_STATUSES: readonly string[] = [
  'CREATED',
  'OPENING',
  'OPENED',
  'CLOSING',
  'CLOSED',
];
const RECEIPT_STATUSES: readonly string[] = [
  'CREATED',
  'DONE',
  'ERROR',
  'CANCELLATION',
  'CANCELLED',
];

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function date(value: unknown): Date | null {
  const raw = text(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function errorMessage(transaction: unknown): string | null {
  return isRecord(transaction)
    ? text(transaction.response_error_message)
    : null;
}

function toShift(json: Record<string, unknown>): CheckboxShift {
  const id = text(json.id);
  const status = text(json.status);
  if (!id || !status || !SHIFT_STATUSES.includes(status)) {
    throw new Error('Checkbox sent an unexpected shift');
  }
  const report = json.z_report;
  return {
    id,
    serial: typeof json.serial === 'number' ? json.serial : 0,
    status: status as CheckboxShiftStatus,
    createdAt: date(json.created_at) ?? new Date(0),
    openedAt: date(json.opened_at),
    zReportFiscalCode: isRecord(report) ? text(report.fiscal_code) : null,
    error:
      errorMessage(json.closing_transaction) ??
      errorMessage(json.initial_transaction),
  };
}

function toReceipt(json: Record<string, unknown>): CheckboxReceipt {
  const id = text(json.id);
  const status = text(json.status);
  if (!id || !status || !RECEIPT_STATUSES.includes(status)) {
    throw new Error('Checkbox sent an unexpected receipt');
  }
  return {
    id,
    status: status as CheckboxReceiptStatus,
    fiscalCode: text(json.fiscal_code),
    taxUrl: text(json.tax_url),
    error: errorMessage(json.transaction),
  };
}
