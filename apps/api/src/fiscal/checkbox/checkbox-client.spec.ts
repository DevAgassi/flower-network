import { describe, expect, it, vi } from 'vitest';
import type { CheckboxRegisterConfig } from '../../config/env.schema.js';
import { CheckboxRejectedError } from './checkbox-api.js';
import { CheckboxClient } from './checkbox-client.js';
import type { CheckboxSellBody } from './checkbox-receipt.js';

const LICENSE = 'LICENSE-SECRET-123';
const PIN = 'PIN-SECRET-456';
const PASSWORD = 'PASSWORD-SECRET-789';
const TOKEN = 'TOKEN-SECRET-abc';
const STORE = '0193f1a0-0000-7000-8000-0000000000aa';
const SECRETS = [LICENSE, PIN, PASSWORD, TOKEN, 'cashier-login'];

const registers: Record<string, CheckboxRegisterConfig> = {
  online: { licenseKey: LICENSE, pinCode: PIN },
  [STORE]: {
    licenseKey: LICENSE,
    login: 'cashier-login',
    password: PASSWORD,
  },
};

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

const json = (status: number, body: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const signedIn = (token = TOKEN) => json(200, { access_token: token });

/** A client over a scripted fetch; every request is recorded. */
function setup(handler: Handler) {
  const requests: { method: string; url: URL; init: RequestInit }[] = [];
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ method: init?.method ?? 'GET', url, init: init ?? {} });
    return handler(url, init ?? {});
  });
  const client = new CheckboxClient({
    baseUrl: 'https://cb.example/',
    registers,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => 1_000,
  });
  const call = (register = 'online') => ({ register, deadline: 11_000 });
  return { client, call, requests, fetchMock };
}

const shiftJson = (extra: Record<string, unknown> = {}) => ({
  id: 'shift-1',
  serial: 7,
  status: 'OPENED',
  created_at: '2026-12-13T08:00:00+00:00',
  opened_at: '2026-12-13T08:00:05+00:00',
  ...extra,
});

/** The handler of a register that signs in and answers `next` to the rest. */
const signingIn =
  (next: Handler): Handler =>
  (url, init) =>
    url.pathname.startsWith('/api/v1/cashier/signin')
      ? signedIn()
      : next(url, init);

const headersOf = (init: RequestInit) => init.headers as Record<string, string>;

/** Every message the client throws must be free of secrets. */
async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    const err = error as Error;
    for (const secret of SECRETS) expect(err.message).not.toContain(secret);
    return err;
  }
  throw new Error('expected the call to fail');
}

describe('CheckboxClient', () => {
  describe('headers and sign-in', () => {
    it('signs in by PIN code and sends the headers and the bearer token', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(200, shiftJson())),
      );
      await client.getShift(call(), 'shift-1');

      const [signIn, read] = requests;
      expect(signIn?.method).toBe('POST');
      expect(signIn?.url.href).toBe(
        'https://cb.example/api/v1/cashier/signinPinCode',
      );
      expect(JSON.parse(signIn?.init.body as string)).toEqual({
        pin_code: PIN,
      });
      expect(headersOf(signIn!.init).Authorization).toBeUndefined();
      expect(headersOf(signIn!.init)['X-License-Key']).toBe(LICENSE);

      expect(read?.url.pathname).toBe('/api/v1/shifts/shift-1');
      expect(headersOf(read!.init)).toMatchObject({
        'X-Client-Name': 'flower-network',
        'X-Client-Version': '1',
        'X-License-Key': LICENSE,
        Authorization: `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
      });
    });

    it('signs in by login and password', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(200, shiftJson())),
      );
      await client.getShift(call(STORE), 'shift-1');
      expect(requests[0]?.url.pathname).toBe('/api/v1/cashier/signin');
      expect(JSON.parse(requests[0]?.init.body as string)).toEqual({
        login: 'cashier-login',
        password: PASSWORD,
      });
    });

    it('reuses the token, also for parallel calls', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(200, shiftJson())),
      );
      await Promise.all([
        client.getShift(call(), 'a'),
        client.getShift(call(), 'b'),
      ]);
      await client.getShift(call(), 'c');
      expect(
        requests.filter((r) => r.url.pathname.includes('signin')),
      ).toHaveLength(1);
    });

    it('signs in once per register', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(200, shiftJson())),
      );
      await Promise.all([
        client.getShift(call('online'), 'a'),
        client.getShift(call(STORE), 'b'),
      ]);
      expect(
        requests.filter((r) => r.url.pathname.includes('signin')),
      ).toHaveLength(2);
    });

    it('signs in again once when the token is refused, then succeeds', async () => {
      let tokens = 0;
      let reads = 0;
      const { client, call, requests } = setup((url) => {
        if (url.pathname.includes('signin')) {
          return signedIn(`token-${++tokens}`);
        }
        return ++reads === 1
          ? json(401, { message: 'expired' })
          : json(200, shiftJson());
      });
      const shift = await client.getShift(call(), 'shift-1');
      expect(shift?.id).toBe('shift-1');
      expect(tokens).toBe(2);
      expect(headersOf(requests[3]!.init).Authorization).toBe('Bearer token-2');
    });

    it('fails when the second answer is a refusal too', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(403, { message: 'Forbidden' })),
      );
      const error = await failure(client.getShift(call(), 'shift-1'));
      expect(error.message).toBe(
        'Checkbox answered 403 to GET /api/v1/shifts/{id}: Forbidden',
      );
      expect(
        requests.filter((r) => r.url.pathname.includes('signin')),
      ).toHaveLength(2);
    });

    it('says so when the credentials are refused, and tries again next call', async () => {
      let refuse = true;
      const { client, call } = setup((url) => {
        if (url.pathname.includes('signin')) {
          return refuse
            ? json(403, { message: `bad ${PIN} ${LICENSE}` })
            : signedIn();
        }
        return json(200, shiftJson());
      });
      const error = await failure(client.getShift(call(), 'shift-1'));
      expect(error.message).toBe(
        'Checkbox refused the cashier credentials of register online',
      );
      refuse = false;
      await expect(client.getShift(call(), 'shift-1')).resolves.toBeTruthy();
    });

    it('fails for a register without credentials', async () => {
      const { client, call } = setup(signingIn(() => json(200, {})));
      await expect(client.getShift(call('unknown'), 'x')).rejects.toThrow(
        'Checkbox register unknown is not configured',
      );
    });
  });

  describe('shifts', () => {
    it('maps the current shift and gives null for none or a closed one', async () => {
      let answer: Response = json(200, shiftJson({ status: 'OPENED' }));
      const { client, call } = setup(signingIn(() => answer));
      expect(await client.currentShift(call())).toEqual({
        id: 'shift-1',
        serial: 7,
        status: 'OPENED',
        createdAt: new Date('2026-12-13T08:00:00Z'),
        openedAt: new Date('2026-12-13T08:00:05Z'),
        zReportFiscalCode: null,
        error: null,
      });
      answer = json(200, shiftJson({ status: 'CLOSED' }));
      expect(await client.currentShift(call())).toBeNull();
      answer = new Response(null, { status: 200 });
      expect(await client.currentShift(call())).toBeNull();
      answer = json(200, null);
      expect(await client.currentShift(call())).toBeNull();
      answer = json(404, { message: 'No active shift' });
      expect(await client.currentShift(call())).toBeNull();
    });

    it('maps the Z-report and the error of a shift', async () => {
      const { client, call } = setup(
        signingIn(() =>
          json(
            200,
            shiftJson({
              status: 'CLOSED',
              z_report: { fiscal_code: 'Z-FISCAL' },
              initial_transaction: { response_error_message: 'open failed' },
              closing_transaction: { response_error_message: 'close failed' },
            }),
          ),
        ),
      );
      const shift = await client.getShift(call(), 'shift-1');
      expect(shift?.zReportFiscalCode).toBe('Z-FISCAL');
      expect(shift?.error).toBe('close failed');
    });

    it('gives null for an unknown shift', async () => {
      const { client, call } = setup(
        signingIn(() => json(404, { message: 'not found' })),
      );
      expect(await client.getShift(call(), 'nope')).toBeNull();
    });

    it('takes the latest closed shift that was opened', async () => {
      const { client, call, requests } = setup(
        signingIn(() =>
          json(200, {
            meta: { limit: 10, offset: 0 },
            results: [
              shiftJson({ id: 'refused', status: 'CLOSED', opened_at: null }),
              shiftJson({ id: 'good', status: 'CLOSED' }),
            ],
          }),
        ),
      );
      expect((await client.lastClosedShift(call()))?.id).toBe('good');
      const url = requests[1]!.url;
      expect(url.pathname).toBe('/api/v1/shifts');
      expect(url.searchParams.get('statuses')).toBe('CLOSED');
      expect(url.searchParams.get('desc')).toBe('true');
      expect(url.searchParams.get('limit')).toBe('10');
    });

    it('gives null when no closed shift was opened', async () => {
      const { client, call } = setup(
        signingIn(() => json(200, { meta: {}, results: [] })),
      );
      expect(await client.lastClosedShift(call())).toBeNull();
    });

    it('opens a shift with and without an id', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(202, shiftJson({ status: 'CREATED' }))),
      );
      const autoCloseAt = new Date('2026-12-14T07:30:00Z');
      await client.openShift(call(), { id: 'my-id', autoCloseAt });
      await client.openShift(call(), { id: null, autoCloseAt });
      expect(requests[1]?.url.pathname).toBe('/api/v1/shifts');
      expect(JSON.parse(requests[1]?.init.body as string)).toEqual({
        id: 'my-id',
        auto_close_at: '2026-12-14T07:30:00.000Z',
      });
      expect(JSON.parse(requests[2]?.init.body as string)).toEqual({
        auto_close_at: '2026-12-14T07:30:00.000Z',
      });
    });

    it('closes the shift', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(202, shiftJson({ status: 'CLOSING' }))),
      );
      expect((await client.closeShift(call())).status).toBe('CLOSING');
      expect(requests[1]?.url.pathname).toBe('/api/v1/shifts/close');
      expect(requests[1]?.method).toBe('POST');
      expect(JSON.parse(requests[1]?.init.body as string)).toEqual({});
    });
  });

  describe('receipts', () => {
    const receipt = {
      id: 'r1',
      status: 'DONE',
      fiscal_code: 'FISCAL-1',
      tax_url: 'https://tax.example/r1',
    };

    it('maps a receipt', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(200, receipt)),
      );
      expect(await client.getReceipt(call(), 'r1')).toEqual({
        id: 'r1',
        status: 'DONE',
        fiscalCode: 'FISCAL-1',
        taxUrl: 'https://tax.example/r1',
        error: null,
      });
      expect(requests[1]?.url.pathname).toBe('/api/v1/receipts/r1');
    });

    it('maps the error of a receipt', async () => {
      const { client, call } = setup(
        signingIn(() =>
          json(200, {
            id: 'r1',
            status: 'ERROR',
            transaction: { response_error_message: 'Signature rejected' },
          }),
        ),
      );
      const result = await client.getReceipt(call(), 'r1');
      expect(result).toMatchObject({
        status: 'ERROR',
        error: 'Signature rejected',
        fiscalCode: null,
      });
    });

    it('gives null for an unknown receipt and CREATED for 429', async () => {
      let status = 404;
      const { client, call } = setup(
        signingIn(() => json(status, { message: 'x' })),
      );
      expect(await client.getReceipt(call(), 'r1')).toBeNull();
      status = 429;
      expect(await client.getReceipt(call(), 'r1')).toEqual({
        id: 'r1',
        status: 'CREATED',
        fiscalCode: null,
        taxUrl: null,
        error: null,
      });
    });

    it('creates sell and service receipts with the body as given', async () => {
      const { client, call, requests } = setup(
        signingIn(() => json(201, { ...receipt, status: 'CREATED' })),
      );
      const sell: CheckboxSellBody = {
        id: 'r1',
        goods: [],
        payments: [{ type: 'CASH', value: 100 }],
      };
      await client.createSellReceipt(call(), sell);
      await client.createServiceReceipt(call(), {
        id: 'r2',
        payment: { type: 'CASH', value: -50 },
      });
      expect(requests[1]?.url.pathname).toBe('/api/v1/receipts/sell');
      expect(JSON.parse(requests[1]?.init.body as string)).toEqual(sell);
      expect(requests[2]?.url.pathname).toBe('/api/v1/receipts/service');
      expect(JSON.parse(requests[2]?.init.body as string)).toEqual({
        id: 'r2',
        payment: { type: 'CASH', value: -50 },
      });
    });

    it('turns 422 into a rejection with field paths and without the input', async () => {
      const { client, call } = setup(
        signingIn(() =>
          json(422, {
            message: 'Validation error',
            detail: [
              {
                loc: ['body', 'goods', 0, 'good', 'price'],
                msg: 'ensure this value is greater than 0',
                type: 'value_error',
                input: 'Anna Petrenko +380501234567',
                ctx: { secret: 'personal-data' },
              },
            ],
          }),
        ),
      );
      const error = await failure(
        client.createSellReceipt(call(), { id: 'r1', goods: [], payments: [] }),
      );
      expect(error).toBeInstanceOf(CheckboxRejectedError);
      expect(error.message).toContain('body.goods.0.good.price');
      expect(error.message).toContain('ensure this value is greater than 0');
      expect(error.message).not.toContain('Petrenko');
      expect(error.message).not.toContain('personal-data');
    });
  });

  describe('failures', () => {
    it('names the status, method, path template and message of a 5xx', async () => {
      const { client, call } = setup(
        signingIn(() => json(502, { message: 'Bad gateway' })),
      );
      const error = await failure(client.getReceipt(call(), 'receipt-id-1'));
      expect(error).not.toBeInstanceOf(CheckboxRejectedError);
      expect(error.message).toBe(
        'Checkbox answered 502 to GET /api/v1/receipts/{id}: Bad gateway',
      );
    });

    it('cuts a long message and survives a non-JSON answer', async () => {
      let answer: Response = json(500, { message: 'x'.repeat(500) });
      const { client, call } = setup(signingIn(() => answer));
      const long = await failure(client.closeShift(call()));
      expect(long.message.length).toBeLessThan(300);
      answer = new Response('<html>oops</html>', { status: 500 });
      const html = await failure(client.closeShift(call()));
      expect(html.message).toBe(
        'Checkbox answered 500 to POST /api/v1/shifts/close: no message',
      );
    });

    it('times out at the deadline of the call', async () => {
      const seen: AbortSignal[] = [];
      const client = new CheckboxClient({
        baseUrl: 'https://cb.example',
        registers,
        now: () => 1_000,
        fetch: ((_: string, init: RequestInit) => {
          seen.push(init.signal as AbortSignal);
          return new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason),
            );
          });
        }) as unknown as typeof fetch,
      });
      const error = await failure(
        client.getShift({ register: 'online', deadline: 1_020 }, 'x'),
      );
      expect(error.message).toBe('Checkbox did not answer in time');
      expect(seen).toHaveLength(1);
    });

    it('aborts at once when the deadline has passed', async () => {
      const slow = new CheckboxClient({
        baseUrl: 'https://cb.example',
        registers,
        now: () => 5_000,
        fetch: ((_: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason),
            );
          })) as unknown as typeof fetch,
      });
      await expect(
        slow.getShift({ register: 'online', deadline: 1_000 }, 'x'),
      ).rejects.toThrow('Checkbox did not answer in time');
    });

    it('reports an unreachable Checkbox by its cause code only', async () => {
      const { client, call } = setup(() => {
        throw Object.assign(
          new TypeError(`fetch failed ${LICENSE} ${PIN}`, {
            cause: { code: 'ECONNREFUSED', message: `to ${LICENSE}` },
          }),
        );
      });
      const error = await failure(client.getShift(call(), 'x'));
      expect(error.message).toBe('Checkbox is unreachable: ECONNREFUSED');
    });

    it('reports an unknown network failure without its text', async () => {
      const { client, call } = setup(() => {
        throw new Error(`boom ${TOKEN}`);
      });
      const error = await failure(client.getShift(call(), 'x'));
      expect(error.message).toBe('Checkbox is unreachable: unknown error');
    });

    it('keeps secrets and bodies out of every message', async () => {
      const { client, call } = setup(
        signingIn(() =>
          json(500, {
            message: 'Failed',
            detail: [{ loc: ['body'], msg: 'bad', input: PASSWORD }],
          }),
        ),
      );
      const error = await failure(
        client.createServiceReceipt(call(), {
          id: PASSWORD,
          payment: { type: 'CASH', value: 1 },
        }),
      );
      expect(error.message).not.toContain(PASSWORD);
    });
  });
});
