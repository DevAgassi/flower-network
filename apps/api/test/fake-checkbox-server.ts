import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

/** Credentials of one fake register, one licence key each. */
export type FakeRegisterCredentials =
  | { licenseKey: string; pinCode: string }
  | { licenseKey: string; login: string; password: string };

/** The endpoints of the fake, as names the controls refer to. */
export type FakeEndpoint =
  | 'signin'
  | 'currentShift'
  | 'getShift'
  | 'listShifts'
  | 'openShift'
  | 'closeShift'
  | 'getReceipt'
  | 'sell'
  | 'service';

export interface FakeShift {
  id: string;
  serial: number;
  status: 'CREATED' | 'OPENED' | 'CLOSING' | 'CLOSED';
  createdAt: Date;
  openedAt: Date | null;
  zReportFiscalCode: string | null;
  error: string | null;
  autoCloseAt: string | null;
}

export interface FakeReceipt {
  id: string;
  kind: 'sell' | 'service';
  status: 'CREATED' | 'DONE' | 'ERROR';
  fiscalCode: string | null;
  taxUrl: string | null;
  error: string | null;
  /** The request body as Checkbox got it. */
  body: Record<string, unknown>;
  /** Id of the Checkbox shift the receipt was made in. */
  shiftId: string;
}

interface FakeRegister {
  credentials: FakeRegisterCredentials;
  shifts: Map<string, FakeShift>;
  receipts: Map<string, FakeReceipt>;
  serial: number;
}

type Control =
  { kind: 'lose' } | { kind: 'fail'; status: number; body: unknown };

/**
 * A stateful fake of the Checkbox HTTP API on `node:http` (FSC-03 e2e): the
 * endpoints `CheckboxClient` uses, with the real shapes. One register per
 * licence key; a cashier has one active shift; shifts and receipts settle on
 * the next read (`CREATED` → `OPENED` / `DONE`, `CLOSING` → `CLOSED`), like
 * the real service does in the background. A receipt needs an `OPENED` shift.
 *
 * Controls: lose the answer of the next call to an endpoint (the work is
 * done, then the socket is destroyed), fail the next call with a status
 * before doing anything, choose how new receipts end, close the active shift
 * as Checkbox does at `auto_close_at`.
 */
export class FakeCheckboxServer {
  private server: Server | null = null;
  private readonly registers = new Map<string, FakeRegister>();
  /** Bearer token → licence key it was issued for. */
  private tokens = new Map<string, string>();
  private tokenCounter = 0;
  private readonly controls = new Map<FakeEndpoint, Control[]>();
  /** How new receipts end: `DONE` with a fiscal code, or `ERROR`. */
  receiptOutcome: 'done' | 'error' = 'done';
  /** Calls seen per endpoint (including failed and lost ones). */
  readonly calls: Record<FakeEndpoint, number> = {
    signin: 0,
    currentShift: 0,
    getShift: 0,
    listShifts: 0,
    openShift: 0,
    closeShift: 0,
    getReceipt: 0,
    sell: 0,
    service: 0,
  };

  /** The URL to give `CHECKBOX_API_URL`. */
  get url(): string {
    const address = this.server?.address() as AddressInfo | null;
    if (!address) throw new Error('The fake Checkbox is not listening');
    return `http://127.0.0.1:${address.port}`;
  }

  async listen(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
        else res.destroy();
      });
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(0, '127.0.0.1', resolve),
    );
  }

  async close(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  addRegister(credentials: FakeRegisterCredentials): void {
    this.registers.set(credentials.licenseKey, {
      credentials,
      shifts: new Map(),
      receipts: new Map(),
      serial: 0,
    });
  }

  // Controls

  /** The next call to `endpoint` does its work, then loses its answer. */
  loseNext(endpoint: FakeEndpoint): void {
    this.queue(endpoint, { kind: 'lose' });
  }

  /** The next call to `endpoint` is answered with `status` and does nothing. */
  failNext(
    endpoint: FakeEndpoint,
    status: number,
    body: unknown = { message: 'Injected failure' },
  ): void {
    this.queue(endpoint, { kind: 'fail', status, body });
  }

  /** Every token stops working: the next request is answered `401`. */
  expireTokens(): void {
    this.tokens = new Map();
  }

  /** Checkbox closes the register's active shift by itself (24 hours). */
  autoClose(licenseKey: string): void {
    const register = this.register(licenseKey);
    const shift = [...register.shifts.values()].find(
      (s) => s.status !== 'CLOSED',
    );
    if (!shift) throw new Error('No active shift to auto-close');
    this.close_(register, shift);
  }

  /** Forgets controls that were not used and resets how receipts end. */
  reset(): void {
    this.controls.clear();
    this.receiptOutcome = 'done';
  }

  // Inspection

  shiftsOf(licenseKey: string): FakeShift[] {
    return [...this.register(licenseKey).shifts.values()];
  }

  receiptsOf(licenseKey: string): FakeReceipt[] {
    return [...this.register(licenseKey).receipts.values()];
  }

  private register(licenseKey: string): FakeRegister {
    const register = this.registers.get(licenseKey);
    if (!register) throw new Error(`Unknown licence key ${licenseKey}`);
    return register;
  }

  private queue(endpoint: FakeEndpoint, control: Control): void {
    this.controls.set(endpoint, [
      ...(this.controls.get(endpoint) ?? []),
      control,
    ]);
  }

  // HTTP

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://fake');
    const method = req.method ?? 'GET';
    const text = await readBody(req);
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    const path = url.pathname;

    const route = this.route(method, path);
    if (!route) return send(res, 404, { message: 'Not found' });
    this.calls[route.endpoint]++;

    const control = this.controls.get(route.endpoint)?.shift();
    if (control?.kind === 'fail') {
      return send(res, control.status, control.body);
    }

    const licenseKey = String(req.headers['x-license-key'] ?? '');
    const register = this.registers.get(licenseKey);

    let answer: { status: number; body: unknown };
    if (route.endpoint === 'signin') {
      answer = this.signIn(path, body, register);
    } else {
      const token = String(req.headers.authorization ?? '').replace(
        /^Bearer /,
        '',
      );
      if (this.tokens.get(token) === undefined) {
        return send(res, 401, { message: 'Not authenticated' });
      }
      if (!register || this.tokens.get(token) !== licenseKey) {
        return send(res, 403, { message: 'Wrong licence key' });
      }
      answer = this.serve(route.endpoint, route.id, url, body, register);
    }

    if (control?.kind === 'lose') {
      // The work is done; the caller never learns it.
      res.socket?.destroy();
      return;
    }
    send(res, answer.status, answer.body);
  }

  private route(
    method: string,
    path: string,
  ): { endpoint: FakeEndpoint; id?: string } | null {
    const part = (prefix: string) =>
      decodeURIComponent(path.slice(prefix.length));
    if (
      method === 'POST' &&
      /^\/api\/v1\/cashier\/signin(PinCode)?$/.test(path)
    ) {
      return { endpoint: 'signin' };
    }
    if (method === 'GET' && path === '/api/v1/cashier/shift') {
      return { endpoint: 'currentShift' };
    }
    if (method === 'GET' && path === '/api/v1/shifts') {
      return { endpoint: 'listShifts' };
    }
    if (method === 'POST' && path === '/api/v1/shifts') {
      return { endpoint: 'openShift' };
    }
    if (method === 'POST' && path === '/api/v1/shifts/close') {
      return { endpoint: 'closeShift' };
    }
    if (method === 'GET' && path.startsWith('/api/v1/shifts/')) {
      return { endpoint: 'getShift', id: part('/api/v1/shifts/') };
    }
    if (method === 'POST' && path === '/api/v1/receipts/sell') {
      return { endpoint: 'sell' };
    }
    if (method === 'POST' && path === '/api/v1/receipts/service') {
      return { endpoint: 'service' };
    }
    if (method === 'GET' && path.startsWith('/api/v1/receipts/')) {
      return { endpoint: 'getReceipt', id: part('/api/v1/receipts/') };
    }
    return null;
  }

  private signIn(
    path: string,
    body: Record<string, unknown>,
    register: FakeRegister | undefined,
  ) {
    const credentials = register?.credentials;
    const ok =
      credentials !== undefined &&
      (path.endsWith('signinPinCode')
        ? 'pinCode' in credentials && credentials.pinCode === body.pin_code
        : 'login' in credentials &&
          credentials.login === body.login &&
          credentials.password === body.password);
    if (!ok) return { status: 403, body: { message: 'Wrong credentials' } };
    const token = `token-${++this.tokenCounter}`;
    this.tokens.set(token, credentials.licenseKey);
    return {
      status: 200,
      body: { type: 'bearer', token_type: 'bearer', access_token: token },
    };
  }

  private serve(
    endpoint: FakeEndpoint,
    id: string | undefined,
    url: URL,
    body: Record<string, unknown>,
    register: FakeRegister,
  ): { status: number; body: unknown } {
    const active = () =>
      [...register.shifts.values()].find((s) => s.status !== 'CLOSED');
    switch (endpoint) {
      case 'currentShift': {
        const shift = active();
        return { status: 200, body: shift ? shiftJson(shift) : null };
      }
      case 'getShift': {
        const shift = register.shifts.get(id ?? '');
        if (!shift)
          return { status: 404, body: { message: 'Shift not found' } };
        this.settleShift(register, shift);
        return { status: 200, body: shiftJson(shift) };
      }
      case 'listShifts': {
        const statuses = url.searchParams.getAll('statuses');
        const limit = Number(url.searchParams.get('limit') ?? 25);
        const results = [...register.shifts.values()]
          .filter((s) => !statuses.length || statuses.includes(s.status))
          .sort((a, b) => b.serial - a.serial)
          .slice(0, limit)
          .map(shiftJson);
        return { status: 200, body: { meta: { limit, offset: 0 }, results } };
      }
      case 'openShift': {
        if (active()) {
          return {
            status: 403,
            body: {
              code: 'shift_already_opened',
              message: 'Shift already opened',
            },
          };
        }
        const shiftId =
          typeof body.id === 'string' ? body.id : crypto.randomUUID();
        if (register.shifts.has(shiftId)) {
          return {
            status: 422,
            body: invalid(['body', 'id'], 'id already used'),
          };
        }
        const shift: FakeShift = {
          id: shiftId,
          serial: ++register.serial,
          status: 'CREATED',
          createdAt: new Date(),
          openedAt: null,
          zReportFiscalCode: null,
          error: null,
          autoCloseAt:
            typeof body.auto_close_at === 'string' ? body.auto_close_at : null,
        };
        register.shifts.set(shiftId, shift);
        return { status: 202, body: shiftJson(shift) };
      }
      case 'closeShift': {
        const shift = active();
        if (!shift) {
          return {
            status: 403,
            body: { code: 'shift_not_opened', message: 'Shift is not opened' },
          };
        }
        this.settleShift(register, shift);
        if (shift.status === 'OPENED') shift.status = 'CLOSING';
        return { status: 202, body: shiftJson(shift) };
      }
      case 'getReceipt': {
        const receipt = register.receipts.get(id ?? '');
        if (!receipt)
          return { status: 404, body: { message: 'Receipt not found' } };
        if (receipt.status === 'CREATED') {
          if (this.receiptOutcome === 'error') {
            receipt.status = 'ERROR';
            receipt.error = 'Receipt was refused by the tax service';
          } else {
            receipt.status = 'DONE';
            receipt.fiscalCode = `FN-${receipt.id}`;
            receipt.taxUrl = `https://tax.example/${receipt.id}`;
          }
        }
        return { status: 200, body: receiptJson(receipt) };
      }
      case 'sell':
      case 'service':
        return this.createReceipt(endpoint, body, register);
      case 'signin':
        throw new Error('unreachable');
    }
  }

  /** `CREATED` → `OPENED`, `CLOSING` → `CLOSED`: what happens in the background. */
  private settleShift(register: FakeRegister, shift: FakeShift): void {
    if (shift.status === 'CREATED') {
      shift.status = 'OPENED';
      shift.openedAt = new Date();
    } else if (shift.status === 'CLOSING') {
      this.close_(register, shift);
    }
  }

  private close_(register: FakeRegister, shift: FakeShift): void {
    shift.status = 'CLOSED';
    shift.zReportFiscalCode = `Z-${register.credentials.licenseKey}-${shift.serial}`;
  }

  private createReceipt(
    kind: 'sell' | 'service',
    body: Record<string, unknown>,
    register: FakeRegister,
  ): { status: number; body: unknown } {
    const id = body.id;
    if (typeof id !== 'string' || !id) {
      return { status: 422, body: invalid(['body', 'id'], 'field required') };
    }
    const problem =
      kind === 'sell' ? sellProblem(body, register) : serviceProblem(body);
    if (problem) return { status: 422, body: problem };
    const shift = [...register.shifts.values()].find(
      (s) => s.status !== 'CLOSED',
    );
    if (!shift) {
      return {
        status: 403,
        body: { code: 'shift_not_opened', message: 'Shift is not opened' },
      };
    }
    // No settling here: like the real service, a shift still being opened
    // refuses receipts until a read has seen it `OPENED`.
    if (shift.status !== 'OPENED') {
      return {
        status: 403,
        body: { code: 'shift_not_opened', message: 'Shift is not opened' },
      };
    }
    if (register.receipts.has(id)) {
      return { status: 409, body: { message: 'Receipt id already used' } };
    }
    const receipt: FakeReceipt = {
      id,
      kind,
      status: 'CREATED',
      fiscalCode: null,
      taxUrl: null,
      error: null,
      body,
      shiftId: shift.id,
    };
    register.receipts.set(id, receipt);
    return { status: 201, body: receiptJson(receipt) };
  }
}

/** A `422` body in the shape of Checkbox's `HTTPValidationError`. */
function invalid(loc: (string | number)[], msg: string) {
  return {
    message: 'Validation error',
    detail: [{ loc, msg, type: 'value_error' }],
  };
}

interface Good {
  good?: { price?: unknown; name?: unknown };
  quantity?: unknown;
  is_return?: unknown;
}

/** What Checkbox checks of a sell / return receipt that matters here. */
function sellProblem(body: Record<string, unknown>, register: FakeRegister) {
  const goods = Array.isArray(body.goods) ? (body.goods as Good[]) : [];
  const payments = Array.isArray(body.payments)
    ? (body.payments as { type?: unknown; value?: unknown }[])
    : [];
  if (!goods.length) return invalid(['body', 'goods'], 'at least one good');
  let total = 0;
  for (const [index, line] of goods.entries()) {
    const price = line.good?.price;
    const quantity = line.quantity;
    if (!Number.isInteger(price) || (price as number) <= 0) {
      return invalid(
        ['body', 'goods', index, 'good', 'price'],
        'ensure this value is greater than 0',
      );
    }
    if (!Number.isInteger(quantity) || (quantity as number) <= 0) {
      return invalid(
        ['body', 'goods', index, 'quantity'],
        'ensure this value is greater than 0',
      );
    }
    total += Math.round(((price as number) * (quantity as number)) / 1000);
  }
  const paid = payments.reduce((sum, p) => sum + Number(p.value), 0);
  const mode = body.rounding_mode;
  // With a rounding mode the payment is the goods sum rounded half up to 10 /
  // 50 kopecks, like Checkbox; without one it is exactly the goods sum.
  const step = mode === 'ROUND_10' ? 10 : mode === 'ROUND_50' ? 50 : null;
  if (mode !== undefined && step === null) {
    return invalid(['body', 'rounding_mode'], 'unknown rounding mode');
  }
  const due =
    step === null ? total : Math.floor((total + step / 2) / step) * step;
  if (!payments.length || paid !== due) {
    return invalid(['body', 'payments'], 'payments must add up to the goods');
  }
  const returning = goods.some((line) => line.is_return === true);
  if (returning) {
    const related = body.related_receipt_id;
    if (typeof related !== 'string' || !register.receipts.has(related)) {
      return invalid(['body', 'related_receipt_id'], 'unknown receipt');
    }
  }
  return null;
}

function serviceProblem(body: Record<string, unknown>) {
  const payment = body.payment as
    { type?: unknown; value?: unknown } | undefined;
  if (
    !payment ||
    payment.type !== 'CASH' ||
    !Number.isInteger(payment.value) ||
    payment.value === 0
  ) {
    return invalid(['body', 'payment', 'value'], 'a non-zero cash value');
  }
  return null;
}

function shiftJson(shift: FakeShift) {
  return {
    id: shift.id,
    serial: shift.serial,
    status: shift.status,
    created_at: shift.createdAt.toISOString(),
    opened_at: shift.openedAt?.toISOString() ?? null,
    z_report: shift.zReportFiscalCode
      ? { fiscal_code: shift.zReportFiscalCode }
      : null,
    initial_transaction: shift.error
      ? { response_error_message: shift.error }
      : null,
    closing_transaction: null,
  };
}

function receiptJson(receipt: FakeReceipt) {
  return {
    id: receipt.id,
    status: receipt.status,
    fiscal_code: receipt.fiscalCode,
    tax_url: receipt.taxUrl,
    transaction: receipt.error
      ? { response_error_message: receipt.error }
      : null,
  };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
