// Also run by Node directly (test/run-fake-wayforpay.mjs), so only TypeScript
// syntax that can be erased, and no runtime imports of project files.
import { createHmac } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

/** The calls of the fake, as names the controls refer to. */
export type FakeWayForPayCall = 'purchase' | 'status' | 'refund';

export interface FakePurchase {
  /** The form of the purchase as WayForPay got it. */
  request: Record<string, string>;
  /** Major units, as WayForPay prints them. */
  amount: number;
  transactionStatus: string;
  reason: string;
  reasonCode: number;
  createdDate: number;
  processingDate: number;
  expiresAt: number;
  refundAmount: number;
  /** Refunds that wait for money on the merchant's balance. */
  waiting: number[];
}

/** A callback as WayForPay posts it: JSON labelled as a form. */
export interface FakeCallback {
  body: string;
  contentType: string;
}

type Control = { kind: 'lose' } | { kind: 'answer'; body: Json };

const FORM = 'application/x-www-form-urlencoded';
const PAGE = '/page/';
const OK = { reason: 'Ok', reasonCode: 1100 };

/**
 * A stateful fake of WayForPay on `node:http` (PAY-05): the purchase that
 * answers with the address of a page, `CHECK_STATUS`, `REFUND` and the page
 * where a developer pays or declines. The answers for unknown orders, refused
 * requests, expiry and the shape of a callback copy what the test merchant of
 * the real service answered on 2026-12-24; refunds follow the wiki.
 *
 * Controls: lose the answer of the next call (the work is done, then the
 * socket is destroyed), answer the next call with a given body without doing
 * anything, let refunds wait for the merchant's balance.
 */
export class FakeWayForPayServer {
  private server: Server | null = null;
  private readonly merchantAccount: string;
  private readonly secretKey: string;
  private readonly purchases = new Map<string, FakePurchase>();
  private readonly controls = new Map<FakeWayForPayCall, Control[]>();
  /** New refunds answer `RefundInProcessing`. */
  lowBalance = false;
  /** Calls seen (including lost ones). */
  readonly calls: Record<FakeWayForPayCall, number> = {
    purchase: 0,
    status: 0,
    refund: 0,
  };

  constructor(merchantAccount: string, secretKey: string) {
    this.merchantAccount = merchantAccount;
    this.secretKey = secretKey;
  }

  get url(): string {
    const address = this.server?.address() as AddressInfo | null;
    if (!address) throw new Error('The fake WayForPay is not listening');
    return `http://127.0.0.1:${address.port}`;
  }

  /** The value for `WAYFORPAY_API_URL`. */
  get apiUrl(): string {
    return `${this.url}/api`;
  }

  /** The value for `WAYFORPAY_PAY_URL`. */
  get payUrl(): string {
    return `${this.url}/pay`;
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

  /** The next `call` does its work, then loses its answer. */
  loseNext(call: FakeWayForPayCall): void {
    this.queue(call, { kind: 'lose' });
  }

  /** The next `call` is answered with `body` and does nothing. */
  answerNext(call: FakeWayForPayCall, body: Json): void {
    this.queue(call, { kind: 'answer', body });
  }

  /** Forgets controls that were not used. */
  reset(): void {
    this.controls.clear();
    this.lowBalance = false;
  }

  /** Moves a purchase to a status, as a customer or the bank would. */
  move(
    orderReference: string,
    transactionStatus: string,
    { reason, reasonCode } = OK,
  ): void {
    Object.assign(this.purchase(orderReference), {
      transactionStatus,
      reason,
      reasonCode,
      processingDate: seconds(),
    });
  }

  /** The merchant topped up the balance: the waiting refunds are paid out. */
  payWaitingRefunds(orderReference: string): void {
    const purchase = this.purchase(orderReference);
    for (const amount of purchase.waiting.splice(0)) {
      purchase.refundAmount = plus(purchase.refundAmount, amount);
    }
    this.move(orderReference, 'Refunded');
  }

  // Inspection

  purchase(orderReference: string): FakePurchase {
    const purchase = this.purchases.get(orderReference);
    if (!purchase) throw new Error(`Unknown purchase ${orderReference}`);
    return purchase;
  }

  /**
   * The callback about the purchase as it is now. `signed` changes fields
   * before the signature is made, `forged` after it.
   */
  callback(
    orderReference: string,
    { signed = {}, forged = {} }: { signed?: Json; forged?: Json } = {},
  ): FakeCallback {
    const purchase = this.purchase(orderReference);
    const paid = purchase.transactionStatus === 'Approved';
    const body = this.sign({
      merchantAccount: this.merchantAccount,
      orderReference,
      amount: purchase.amount,
      currency: purchase.request.currency,
      authCode: paid ? '541963' : '',
      email: 'payer@example.com',
      phone: '380440000000',
      createdDate: purchase.createdDate,
      processingDate: purchase.processingDate,
      cardPan: paid ? '44****1902' : '',
      cardType: paid ? 'Visa' : null,
      issuerBankCountry: null,
      issuerBankName: null,
      recToken: paid ? 'fake-card-token' : null,
      transactionStatus: purchase.transactionStatus,
      reason: purchase.reason,
      reasonCode: purchase.reasonCode,
      fee: 0,
      paymentSystem: 'card',
      ...signed,
    });
    return { body: JSON.stringify({ ...body, ...forged }), contentType: FORM };
  }

  /** The signature of an `accept`, as WayForPay checks it. */
  accepts(answer: Json, orderReference: string): boolean {
    return (
      answer.orderReference === orderReference &&
      answer.status === 'accept' &&
      answer.signature ===
        this.hash([orderReference, 'accept', String(answer.time)])
    );
  }

  private queue(call: FakeWayForPayCall, control: Control): void {
    this.controls.set(call, [...(this.controls.get(call) ?? []), control]);
  }

  private hash(values: string[]): string {
    return createHmac('md5', this.secretKey)
      .update(values.join(';'), 'utf8')
      .digest('hex');
  }

  private sign(body: Json): Json {
    const values = [
      body.merchantAccount,
      body.orderReference,
      body.amount,
      body.currency,
      body.authCode,
      body.cardPan,
      body.transactionStatus,
      body.reasonCode,
    ].map((value) => String((value as string | number | null) ?? ''));
    return { ...body, merchantSignature: this.hash(values) };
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
    if (req.method !== 'POST') return void res.writeHead(404).end();
    if (url.pathname === '/pay') {
      const form = Object.fromEntries(new URLSearchParams(text));
      // The real service labels this JSON as HTML, too.
      return this.answer(res, 'purchase', 'text/html; charset=UTF-8', () =>
        this.open(form),
      );
    }
    if (url.pathname !== '/api') return void res.writeHead(404).end();
    const body = JSON.parse(text) as Json;
    const call = body.transactionType === 'REFUND' ? 'refund' : 'status';
    this.answer(res, call, 'application/json', () =>
      call === 'refund' ? this.refund(body) : this.status(body),
    );
  }

  private answer(
    res: ServerResponse,
    call: FakeWayForPayCall,
    contentType: string,
    work: () => Json,
  ): void {
    this.calls[call] += 1;
    const control = this.controls.get(call)?.shift();
    const body = control?.kind === 'answer' ? control.body : work();
    if (control?.kind === 'lose') {
      // The work is done; the caller never learns it.
      res.socket?.destroy();
      return;
    }
    res
      .writeHead(200, { 'content-type': contentType })
      .end(JSON.stringify(body));
  }

  private open(form: Record<string, string>): Json {
    const { orderReference = '', amount = '' } = form;
    const signature = this.hash([
      form.merchantAccount ?? '',
      form.merchantDomainName ?? '',
      orderReference,
      form.orderDate ?? '',
      amount,
      form.currency ?? '',
      form['productName[]'] ?? '',
      form['productCount[]'] ?? '',
      form['productPrice[]'] ?? '',
    ]);
    if (form.merchantSignature !== signature) {
      return this.declined(orderReference, 'Invalid signature', 1113);
    }
    const now = seconds();
    this.purchases.set(orderReference, {
      request: form,
      amount: Number(amount),
      transactionStatus: 'InProcessing',
      reason: 'Transaction in processing',
      reasonCode: 1131,
      createdDate: now,
      processingDate: now,
      expiresAt: now + Number(form.orderTimeout),
      refundAmount: 0,
      waiting: [],
    });
    return { url: `${this.url}${PAGE}${orderReference}` };
  }

  private status(body: Json): Json {
    const reference = String(body.orderReference);
    if (
      body.merchantSignature !== this.hash([this.merchantAccount, reference])
    ) {
      return this.sign(this.declined(reference, 'Invalid signature', 1113));
    }
    const purchase = this.purchases.get(reference);
    if (!purchase) {
      return this.sign({
        ...this.declined(reference, 'Order Not Found', 1127),
        amount: '',
        currency: '',
        refundAmount: 0,
      });
    }
    if (
      purchase.transactionStatus === 'InProcessing' &&
      seconds() >= purchase.expiresAt
    ) {
      this.move(reference, 'Expired', {
        reason: 'Cardholder session expired',
        reasonCode: 1124,
      });
    }
    return this.sign({
      merchantAccount: this.merchantAccount,
      orderReference: reference,
      amount: purchase.amount,
      currency: purchase.request.currency,
      authCode: '',
      cardPan: '',
      transactionStatus: purchase.transactionStatus,
      reason: purchase.reason,
      reasonCode: purchase.reasonCode,
      refundAmount: purchase.refundAmount,
      fee: 0,
    });
  }

  private refund(body: Json): Json {
    const reference = String(body.orderReference);
    const signature = this.hash([
      this.merchantAccount,
      reference,
      String(body.amount),
      String(body.currency),
    ]);
    if (body.merchantSignature !== signature) {
      return this.declined(reference, 'Invalid signature', 1113);
    }
    const purchase = this.purchases.get(reference);
    if (!purchase) return this.declined(reference, 'Order Not Found', 1127);
    if (!['Approved', 'Refunded'].includes(purchase.transactionStatus)) {
      return this.declined(reference, 'Illegal Order State', 1126);
    }
    const amount = Number(body.amount);
    if (plus(purchase.refundAmount, amount) > purchase.amount) {
      return this.declined(reference, 'Invalid Amount', 1130);
    }
    const answer = {
      merchantAccount: this.merchantAccount,
      orderReference: reference,
    };
    if (this.lowBalance) {
      purchase.waiting.push(amount);
      const waiting = { reason: 'RefundInProcessing', reasonCode: 1138 };
      this.move(reference, 'RefundInProcessing', waiting);
      return { ...answer, transactionStatus: 'RefundInProcessing', ...waiting };
    }
    purchase.refundAmount = plus(purchase.refundAmount, amount);
    this.move(reference, 'Refunded');
    return { ...answer, transactionStatus: 'Refunded', ...OK };
  }

  private declined(
    orderReference: string,
    reason: string,
    reasonCode: number,
  ): Json {
    return {
      merchantAccount: this.merchantAccount,
      orderReference,
      transactionStatus: 'Declined',
      reason,
      reasonCode,
    };
  }

  // The payment page

  private async page(
    method: string,
    url: URL,
    res: ServerResponse,
  ): Promise<void> {
    const reference = url.pathname.slice(PAGE.length);
    const purchase = this.purchases.get(reference);
    if (!purchase) return void res.writeHead(404).end();
    if (method !== 'POST') return html(res, pageHtml(purchase));
    if (purchase.transactionStatus === 'InProcessing') {
      if (url.searchParams.get('result') === 'pay') {
        this.move(reference, 'Approved');
      } else {
        this.move(reference, 'Declined', {
          reason: 'Declined To Card Issuer',
          reasonCode: 1101,
        });
      }
      await this.deliver(reference);
    }
    html(res, returnHtml(purchase, reference));
  }

  /** Posts the callback; the real service repeats it for four days. */
  private async deliver(orderReference: string): Promise<void> {
    const { body, contentType } = this.callback(orderReference);
    const { serviceUrl } = this.purchase(orderReference).request;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(String(serviceUrl), {
          method: 'POST',
          headers: { 'content-type': contentType },
          body,
        });
        const answer = (await response.json()) as Json;
        if (this.accepts(answer, orderReference)) return;
        console.warn('The callback was not accepted');
      } catch {
        // The API is not running: try again, then give up.
      }
    }
  }
}

function pageHtml(purchase: FakePurchase): string {
  const { request } = purchase;
  const button = (result: string, label: string) =>
    `<form method="post" action="?result=${result}"><button>${label}</button></form>`;
  return `<!doctype html><meta charset="utf-8"><title>Fake WayForPay</title>
<h1>Fake WayForPay</h1>
<p>${escapeHtml(String(request['productName[]']))}: ${escapeHtml(String(request.amount))} UAH, ${purchase.transactionStatus}</p>
${button('pay', 'Pay')}${button('decline', 'Decline')}`;
}

/** WayForPay sends the customer back with a form that submits itself. */
function returnHtml(purchase: FakePurchase, reference: string): string {
  const field = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
  return `<!doctype html><meta charset="utf-8"><title>Fake WayForPay</title>
<form method="post" enctype="multipart/form-data" action="${escapeHtml(String(purchase.request.returnUrl))}">
${field('orderReference', reference)}${field('reason', purchase.reason)}${field('reasonCode', String(purchase.reasonCode))}
</form><script>document.forms[0].submit()</script>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function html(res: ServerResponse, body: string): void {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
}

function seconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Adds two decimal amounts without a float tail. */
function plus(a: number, b: number): number {
  return Math.round((a + b) * 100) / 100;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
