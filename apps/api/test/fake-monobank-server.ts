// Also run by Node directly (test/run-fake-monobank.mjs), so only TypeScript
// syntax that can be erased, and no runtime imports of project files.
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

/** The endpoints of the fake, as names the controls refer to. */
export type FakeMonobankEndpoint =
  'create' | 'status' | 'cancel' | 'pubkey' | 'details';

export type FakeInvoiceStatus =
  | 'created'
  | 'processing'
  | 'hold'
  | 'success'
  | 'failure'
  | 'reversed'
  | 'expired';

export interface FakeCancel {
  status: 'processing' | 'success' | 'failure';
  amount: number;
  extRef: string | undefined;
  createdDate: string;
  modifiedDate: string;
}

export interface FakeInvoice {
  id: string;
  status: FakeInvoiceStatus;
  /** The body of the create request as monobank got it. */
  request: Json;
  expiresAt: number;
  createdDate: string;
  modifiedDate: string;
  failureReason: string | null;
  cancels: FakeCancel[];
}

/** A signed webhook: post `body` exactly as it is, with `signature` in `x-sign`. */
export interface FakeWebhook {
  body: string;
  signature: string;
}

type Control =
  { kind: 'lose' } | { kind: 'fail'; status: number; body: unknown };

const CREATE = '/api/merchant/invoice/create';
const STATUS = '/api/merchant/invoice/status';
const CANCEL = '/api/merchant/invoice/cancel';
const PUBKEY = '/api/merchant/pubkey';
const DETAILS = '/api/merchant/details';
const PAGE = '/pay/';
const DEFAULT_VALIDITY_SECONDS = 24 * 60 * 60;

/**
 * A stateful fake of monobank acquiring on `node:http` (PAY-04): the
 * endpoints `MonobankProvider` uses, with the shapes of the OpenAPI document
 * monobank publishes, and a page where a developer pays or declines an
 * invoice. Webhooks are signed with a key pair of the fake.
 *
 * Controls: lose the answer of the next call (the work is done, then the
 * socket is destroyed), fail the next call with a status before doing
 * anything, choose how new cancellations end, replace the key pair.
 */
export class FakeMonobankServer {
  private server: Server | null = null;
  private readonly token: string | null;
  private readonly invoices = new Map<string, FakeInvoice>();
  private readonly controls = new Map<FakeMonobankEndpoint, Control[]>();
  private keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  private invoiceCounter = 0;
  private clock = 0;
  /** How a new cancellation ends. */
  cancelOutcome: FakeCancel['status'] = 'success';
  /** Calls seen per endpoint (including failed and lost ones). */
  readonly calls: Record<FakeMonobankEndpoint, number> = {
    create: 0,
    status: 0,
    cancel: 0,
    pubkey: 0,
    details: 0,
  };

  /** `token: null` accepts any non-empty token (local development). */
  constructor(token: string | null) {
    this.token = token;
  }

  /** The URL to give `MONOBANK_API_URL`. */
  get url(): string {
    const address = this.server?.address() as AddressInfo | null;
    if (!address) throw new Error('The fake monobank is not listening');
    return `http://127.0.0.1:${address.port}`;
  }

  async listen(port = 0): Promise<void> {
    const server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
        else res.destroy();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    this.server = server;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Controls

  /** The next call to `endpoint` does its work, then loses its answer. */
  loseNext(endpoint: FakeMonobankEndpoint): void {
    this.queue(endpoint, { kind: 'lose' });
  }

  /** The next call to `endpoint` is answered with `status` and does nothing. */
  failNext(
    endpoint: FakeMonobankEndpoint,
    status: number,
    body: unknown = { errCode: 'INTERNAL_ERROR', errText: 'Injected failure' },
  ): void {
    this.queue(endpoint, { kind: 'fail', status, body });
  }

  /** monobank starts to sign with a new key. */
  rotateKey(): void {
    this.keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  }

  /** Forgets controls that were not used and resets how cancellations end. */
  reset(): void {
    this.controls.clear();
    this.cancelOutcome = 'success';
  }

  /** Moves an invoice to `status`, as a customer or the bank would. */
  move(
    invoiceId: string,
    status: FakeInvoiceStatus,
    failureReason: string | null = null,
  ): void {
    const invoice = this.invoice(invoiceId);
    invoice.status = status;
    invoice.failureReason = failureReason;
    invoice.modifiedDate = this.now();
  }

  /** The bank finishes the cancellations it had in `processing`. */
  finishCancels(invoiceId: string, status: 'success' | 'failure'): void {
    const invoice = this.invoice(invoiceId);
    for (const cancel of invoice.cancels) {
      if (cancel.status !== 'processing') continue;
      cancel.status = status;
      cancel.modifiedDate = this.now();
    }
    this.applyCancels(invoice);
  }

  // Inspection

  invoice(invoiceId: string): FakeInvoice {
    const invoice = this.invoices.get(invoiceId);
    if (!invoice) throw new Error(`Unknown invoice ${invoiceId}`);
    return invoice;
  }

  /** The webhook monobank would send about the invoice as it is now. */
  webhook(invoiceId: string, change: Json = {}): FakeWebhook {
    return this.signed({ ...invoiceJson(this.invoice(invoiceId)), ...change });
  }

  /** `body` signed with the current key, or with `key`. */
  signed(body: Json, key: KeyObject = this.keys.privateKey): FakeWebhook {
    const text = JSON.stringify(body);
    return {
      body: text,
      signature: sign('sha256', Buffer.from(text), key).toString('base64'),
    };
  }

  private queue(endpoint: FakeMonobankEndpoint, control: Control): void {
    this.controls.set(endpoint, [
      ...(this.controls.get(endpoint) ?? []),
      control,
    ]);
  }

  /** A time that differs between two changes in the same millisecond. */
  private now(): string {
    this.clock = Math.max(this.clock + 1, Date.now());
    return new Date(this.clock).toISOString();
  }

  // HTTP

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake');
    const text = await readBody(req);
    if (url.pathname.startsWith(PAGE)) {
      return this.page(req.method ?? 'GET', url, res);
    }
    const endpoint = endpointOf(`${req.method} ${url.pathname}`);
    if (!endpoint) return error(res, 404, 'NOT_FOUND', 'no such method');
    this.calls[endpoint] += 1;

    const control = this.controls.get(endpoint)?.shift();
    if (control?.kind === 'fail') {
      return send(res, control.status, control.body);
    }
    const token = req.headers['x-token'];
    if (!token) {
      return error(
        res,
        400,
        'BAD_REQUEST',
        "Missing required header 'X-Token'",
      );
    }
    if (this.token !== null && token !== this.token) {
      return error(res, 403, 'FORBIDDEN', 'forbidden');
    }

    const answer = this.serve(endpoint, url, text ? parse(text) : {});
    if (control?.kind === 'lose') {
      // The work is done; the caller never learns it.
      res.socket?.destroy();
      return;
    }
    send(res, answer.status, answer.body);
  }

  private serve(
    endpoint: FakeMonobankEndpoint,
    url: URL,
    body: Json,
  ): { status: number; body: unknown } {
    switch (endpoint) {
      case 'pubkey': {
        const pem = this.keys.publicKey.export({ type: 'spki', format: 'pem' });
        return ok({ key: Buffer.from(pem).toString('base64') });
      }
      case 'details':
        // Not a `test_` id: the provider refuses those unless told otherwise.
        return ok({
          merchantId: 'fake_merchant',
          merchantName: 'Fake monobank',
          edrpou: '4242424242',
        });
      case 'create':
        return this.create(body);
      case 'status': {
        const invoice = this.invoices.get(
          url.searchParams.get('invoiceId') ?? '',
        );
        if (!invoice) return refused(404, 'NOT_FOUND', 'invoice not found');
        if (invoice.status === 'created' && Date.now() >= invoice.expiresAt) {
          this.move(invoice.id, 'expired');
        }
        return ok(invoiceJson(invoice));
      }
      case 'cancel':
        return this.cancel(body);
    }
  }

  private create(body: Json): { status: number; body: unknown } {
    if (!Number.isInteger(body.amount) || (body.amount as number) <= 0) {
      return refused(400, 'BAD_REQUEST', 'invalid amount');
    }
    const id = `p2_fake${Date.now().toString(36)}${++this.invoiceCounter}`;
    const createdDate = this.now();
    const validity = Number(body.validity ?? DEFAULT_VALIDITY_SECONDS);
    this.invoices.set(id, {
      id,
      status: 'created',
      request: body,
      expiresAt: Date.now() + validity * 1000,
      createdDate,
      modifiedDate: createdDate,
      failureReason: null,
      cancels: [],
    });
    return ok({ invoiceId: id, pageUrl: `${this.url}${PAGE}${id}` });
  }

  private cancel(body: Json): { status: number; body: unknown } {
    const invoice = this.invoices.get(String(body.invoiceId));
    if (!invoice) return refused(404, 'NOT_FOUND', 'invoice not found');
    const amount = Number(body.amount ?? invoice.request.amount);
    if (invoice.status !== 'success' || amount > this.left(invoice)) {
      return refused(400, 'BAD_REQUEST', 'nothing to cancel');
    }
    const createdDate = this.now();
    const cancel: FakeCancel = {
      status: this.cancelOutcome,
      amount,
      extRef: body.extRef as string | undefined,
      createdDate,
      modifiedDate: createdDate,
    };
    invoice.cancels.push(cancel);
    this.applyCancels(invoice);
    return ok({
      status: cancel.status,
      createdDate,
      modifiedDate: cancel.modifiedDate,
    });
  }

  /** What was paid and has not been returned. */
  private left(invoice: FakeInvoice): number {
    return invoice.cancels
      .filter((c) => c.status !== 'failure')
      .reduce((sum, c) => sum - c.amount, invoice.request.amount as number);
  }

  private applyCancels(invoice: FakeInvoice): void {
    invoice.modifiedDate = this.now();
    const returned = invoice.cancels.every((c) => c.status !== 'processing');
    if (returned && this.left(invoice) === 0) invoice.status = 'reversed';
  }

  // The payment page

  private async page(
    method: string,
    url: URL,
    res: ServerResponse,
  ): Promise<void> {
    const invoice = this.invoices.get(url.pathname.slice(PAGE.length));
    if (!invoice) return error(res, 404, 'NOT_FOUND', 'invoice not found');
    if (method !== 'POST') return html(res, pageHtml(invoice));
    const paid = url.searchParams.get('result') === 'success';
    if (invoice.status === 'created') {
      this.move(
        invoice.id,
        paid ? 'success' : 'failure',
        paid ? null : 'Declined on the fake page',
      );
      await this.deliver(invoice);
    }
    res.writeHead(303, { location: String(invoice.request.redirectUrl) }).end();
  }

  /** Posts the webhook like monobank: up to three tries until a `200`. */
  private async deliver(invoice: FakeInvoice): Promise<void> {
    const { body, signature } = this.webhook(invoice.id);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(String(invoice.request.webHookUrl), {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sign': signature },
          body,
        });
        if (response.status === 200) return;
      } catch {
        // The API is not running: try again, then give up.
      }
    }
  }
}

function endpointOf(route: string): FakeMonobankEndpoint | null {
  switch (route) {
    case `POST ${CREATE}`:
      return 'create';
    case `GET ${STATUS}`:
      return 'status';
    case `POST ${CANCEL}`:
      return 'cancel';
    case `GET ${PUBKEY}`:
      return 'pubkey';
    case `GET ${DETAILS}`:
      return 'details';
    default:
      return null;
  }
}

function invoiceJson(invoice: FakeInvoice): Json {
  const { amount, ccy, merchantPaymInfo } = invoice.request;
  const info = (merchantPaymInfo ?? {}) as Json;
  return {
    invoiceId: invoice.id,
    status: invoice.status,
    ...(invoice.failureReason && {
      failureReason: invoice.failureReason,
      errCode: '59',
    }),
    amount,
    ccy: ccy ?? 980,
    ...(invoice.status === 'success' && {
      finalAmount: amount,
      paymentInfo: { maskedPan: '444403******1902', paymentSystem: 'visa' },
    }),
    createdDate: invoice.createdDate,
    modifiedDate: invoice.modifiedDate,
    reference: info.reference,
    destination: info.destination,
    ...(invoice.cancels.length > 0 && {
      cancelList: invoice.cancels.map((c) => ({
        ...c,
        ccy: ccy ?? 980,
        ...(c.status === 'success' && {
          approvalCode: '662476',
          rrn: '060189181768',
        }),
      })),
    }),
  };
}

function pageHtml(invoice: FakeInvoice): string {
  const info = (invoice.request.merchantPaymInfo ?? {}) as Json;
  const button = (result: string, label: string) =>
    `<form method="post" action="?result=${result}"><button>${label}</button></form>`;
  return `<!doctype html><meta charset="utf-8"><title>Fake monobank</title>
<h1>Fake monobank</h1>
<p>${escapeHtml(String(info.destination))}: ${Number(invoice.request.amount) / 100} UAH, ${invoice.status}</p>
${button('success', 'Pay')}${button('failure', 'Decline')}`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function ok(body: unknown) {
  return { status: 200, body };
}

function refused(status: number, errCode: string, errText: string) {
  return { status, body: { errCode, errText } };
}

function error(
  res: ServerResponse,
  status: number,
  errCode: string,
  errText: string,
): void {
  send(res, status, { errCode, errText });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify(body));
}

function html(res: ServerResponse, body: string): void {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
}

function parse(text: string): Json {
  return JSON.parse(text) as Json;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
