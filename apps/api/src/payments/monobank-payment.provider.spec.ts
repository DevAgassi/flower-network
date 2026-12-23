import { generateKeyPairSync, sign } from 'node:crypto';
import { MonobankProvider } from './monobank-payment.provider.js';
import { InvalidWebhookError } from './payment-provider.js';

const TOKEN = 'secret-merchant-token';
const PAYMENT_ID = '01a240f5-75c2-745f-9cb3-3e8aae128adb';
const REFUND_ID = '01a240f5-75c2-745f-9cb3-3e8aae128adc';
const INVOICE_ID = 'p2_9ZgpZVsl3';

/** With `sandbox` on, no request about the merchant precedes an invoice. */
const make = (sandbox = true) =>
  new MonobankProvider({
    token: TOKEN,
    apiUrl: 'https://mono.test',
    apiPublicUrl: 'https://api.example.com',
    sandbox,
  });

const newKeys = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
type Keys = ReturnType<typeof newKeys>;

/** The public key as `GET /api/merchant/pubkey` sends it. */
const keyAnswer = (keys: Keys) =>
  json({
    key: Buffer.from(
      keys.publicKey.export({ type: 'spki', format: 'pem' }),
    ).toString('base64'),
  });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const mockFetch = () => vi.spyOn(globalThis, 'fetch');
const answer = (body: unknown, status = 200) =>
  mockFetch().mockResolvedValue(json(body, status));

/** The request the provider made, with the body parsed. */
const sent = (spy: ReturnType<typeof mockFetch>, call = 0) => {
  const [url, init] = spy.mock.calls[call]!;
  return {
    url,
    init: init!,
    body: init!.body ? JSON.parse(init!.body as string) : undefined,
  };
};

const invoice = (extra: Record<string, unknown> = {}) => ({
  invoiceId: INVOICE_ID,
  status: 'success',
  amount: 12345,
  ccy: 980,
  createdDate: '2026-03-04T05:00:00Z',
  modifiedDate: '2026-03-04T05:06:07Z',
  reference: PAYMENT_ID,
  ...extra,
});

/** A webhook request signed with `keys`; the parsed body is left out on purpose. */
const hook = (keys: Keys, body: unknown = invoice()) => {
  const rawBody = Buffer.from(
    typeof body === 'string' ? body : JSON.stringify(body),
  );
  return {
    headers: {
      'x-sign': sign('sha256', rawBody, keys.privateKey).toString('base64'),
    },
    body: undefined,
    rawBody,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('MonobankProvider.createPayment', () => {
  const input = {
    paymentId: PAYMENT_ID,
    orderNumber: 'R123',
    amount: 12345n,
    currency: 'UAH',
    expiresAt: new Date('2026-03-04T05:15:00.900Z'),
    returnUrl: 'https://shop.example.com/uk/orders/tok?payment=return',
    language: 'uk-UA',
  };
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-03-04T05:00:00Z'),
    });
  });

  it('opens an invoice that ends with the payment deadline', async () => {
    const spy = answer({
      invoiceId: INVOICE_ID,
      pageUrl: 'https://pay.mbnk.biz/p2_9ZgpZVsl3',
    });
    expect(await make().createPayment(input)).toEqual({
      status: 'pending',
      providerRef: INVOICE_ID,
      redirectUrl: 'https://pay.mbnk.biz/p2_9ZgpZVsl3',
    });
    const { url, init, body } = sent(spy);
    expect(url).toBe('https://mono.test/api/merchant/invoice/create');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'x-token': TOKEN, 'content-type': 'application/json' },
      redirect: 'error',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(body).toEqual({
      amount: 12345,
      ccy: 980,
      merchantPaymInfo: { reference: PAYMENT_ID, destination: 'Order R123' },
      redirectUrl: input.returnUrl,
      webHookUrl: 'https://api.example.com/payments/webhooks/monobank',
      validity: 900,
      paymentType: 'debit',
    });
  });

  it('opens no invoice less than a minute before the deadline', async () => {
    const spy = answer({});
    const at = (seconds: number) => ({
      ...input,
      expiresAt: new Date(Date.now() + seconds * 1000),
    });
    expect(await make().createPayment(at(59))).toMatchObject({
      status: 'failed',
      providerRef: null,
    });
    expect(spy).not.toHaveBeenCalled();
    await expect(make().createPayment(at(60))).rejects.toThrow(/no invoice id/);
  });

  describe('without sandbox', () => {
    const page = { invoiceId: INVOICE_ID, pageUrl: 'https://pay.test/1' };
    const merchant = (merchantId?: string) =>
      json({ merchantId, merchantName: 'Shop', edrpou: '4242424242' });
    const urls = (spy: ReturnType<typeof mockFetch>) =>
      spy.mock.calls.map(([url]) => (url as string).split('/merchant/')[1]);

    it('opens no invoice with a test token', async () => {
      const spy = mockFetch().mockResolvedValueOnce(
        merchant('test_A4EaPDryzz'),
      );
      const provider = make(false);
      for (let i = 0; i < 2; i += 1) {
        expect(await provider.createPayment(input)).toEqual({
          status: 'failed',
          providerRef: null,
          reason: expect.stringContaining('test token'),
        });
      }
      expect(urls(spy)).toEqual(['details']);
    });

    it('asks for the merchant once, then opens invoices', async () => {
      const spy = mockFetch()
        .mockResolvedValueOnce(merchant('12o4Vv7EWy'))
        .mockImplementation(() => Promise.resolve(json(page)));
      const provider = make(false);
      await provider.createPayment(input);
      expect(await provider.createPayment(input)).toMatchObject({
        status: 'pending',
      });
      expect(urls(spy)).toEqual([
        'details',
        'invoice/create',
        'invoice/create',
      ]);
    });

    it('opens no invoice while the merchant is unknown, and asks again', async () => {
      const spy = mockFetch()
        .mockResolvedValueOnce(json({}, 500))
        .mockResolvedValueOnce(merchant())
        .mockResolvedValueOnce(merchant('12o4Vv7EWy'))
        .mockResolvedValueOnce(json(page));
      const provider = make(false);
      await expect(provider.createPayment(input)).rejects.toThrow(
        /merchant request answered 500/,
      );
      await expect(provider.createPayment(input)).rejects.toThrow(
        /no merchant id/,
      );
      expect(await provider.createPayment(input)).toMatchObject({
        status: 'pending',
      });
      expect(urls(spy)).toEqual([
        'details',
        'details',
        'details',
        'invoice/create',
      ]);
    });
  });

  it('throws on an error answer, without the token in the message', async () => {
    answer({ errCode: 'FORBIDDEN', errText: 'forbidden' }, 403);
    const failure = make().createPayment(input);
    await expect(failure).rejects.toThrow(
      'monobank invoice request answered 403: FORBIDDEN: forbidden',
    );
    await expect(failure).rejects.not.toThrow(TOKEN);
    mockFetch().mockResolvedValue(new Response('<html>', { status: 200 }));
    await expect(make().createPayment(input)).rejects.toThrow(/not readable/);
  });

  it('refuses an amount a JSON number cannot hold', async () => {
    const spy = answer({});
    await expect(
      make().createPayment({ ...input, amount: 2n ** 53n }),
    ).rejects.toThrow(/too large/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('MonobankProvider.parseWebhook', () => {
  it('reads a signed success', async () => {
    const keys = newKeys();
    const spy = mockFetch().mockResolvedValue(keyAnswer(keys));
    expect(await make().parseWebhook(hook(keys))).toEqual({
      eventKey: `${INVOICE_ID}:success:2026-03-04T05:06:07Z`,
      paymentId: PAYMENT_ID,
      status: 'success',
      outcome: 'completed',
      providerRef: INVOICE_ID,
      amount: 12345n,
      currency: 'UAH',
      reason: undefined,
      payload: invoice(),
    });
    expect(sent(spy)).toMatchObject({
      url: 'https://mono.test/api/merchant/pubkey',
      init: { headers: { 'x-token': TOKEN } },
    });
  });

  it.each([
    ['created', 'pending'],
    ['processing', 'pending'],
    ['failure', 'failed'],
    ['expired', 'failed'],
    ['reversed', 'ignored'],
    ['hold', 'ignored'],
    ['something_new', 'ignored'],
  ])('maps %s to %s', async (status, outcome) => {
    const keys = newKeys();
    mockFetch().mockResolvedValue(keyAnswer(keys));
    const event = await make().parseWebhook(hook(keys, invoice({ status })));
    expect(event).toMatchObject({ status, outcome });
  });

  it('gives the reason of a failure and the number of another currency', async () => {
    const keys = newKeys();
    mockFetch().mockResolvedValue(keyAnswer(keys));
    const event = await make().parseWebhook(
      hook(
        keys,
        invoice({
          status: 'failure',
          failureReason: 'Declined',
          errCode: '59',
          ccy: 840,
          reference: 'not ours',
        }),
      ),
    );
    expect(event).toMatchObject({
      reason: 'Declined (59)',
      currency: '840',
      paymentId: null,
    });
  });

  it('refuses a request without a signature or body, asking for no key', async () => {
    const spy = mockFetch();
    const signed = hook(newKeys());
    for (const request of [
      { ...signed, headers: {} },
      { ...signed, rawBody: undefined },
      { ...signed, rawBody: Buffer.alloc(0) },
    ]) {
      await expect(make().parseWebhook(request)).rejects.toThrow(
        InvalidWebhookError,
      );
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a changed body, another key and a signature that is not one', async () => {
    const keys = newKeys();
    mockFetch().mockImplementation(() => Promise.resolve(keyAnswer(keys)));
    const provider = make();
    const signed = hook(keys);
    const changed = Buffer.from(
      signed.rawBody.toString().replace('12345', '12346'),
    );
    for (const request of [
      { ...signed, rawBody: changed },
      hook(newKeys()),
      { ...signed, headers: { 'x-sign': 'garbage' } },
    ]) {
      await expect(provider.parseWebhook(request)).rejects.toThrow(
        InvalidWebhookError,
      );
    }
  });

  it('refuses a signed body that is no invoice or a success without an amount', async () => {
    const keys = newKeys();
    mockFetch().mockResolvedValue(keyAnswer(keys));
    const provider = make();
    for (const body of [
      'not json',
      [],
      invoice({ invoiceId: undefined }),
      invoice({ status: undefined }),
      invoice({ amount: undefined }),
      invoice({ amount: 1.5 }),
      invoice({ ccy: undefined }),
      invoice({ invoiceId: 'x'.repeat(200) }),
    ]) {
      await expect(provider.parseWebhook(hook(keys, body))).rejects.toThrow(
        InvalidWebhookError,
      );
    }
  });

  it('gives two changes of one status different keys', async () => {
    const keys = newKeys();
    mockFetch().mockResolvedValue(keyAnswer(keys));
    const provider = make();
    const first = await provider.parseWebhook(hook(keys));
    const second = await provider.parseWebhook(
      hook(keys, invoice({ modifiedDate: '2026-03-05T00:00:00Z' })),
    );
    expect(second.eventKey).not.toBe(first.eventKey);
  });
});

describe('MonobankProvider webhook key', () => {
  const at = (minutes: number) =>
    vi.setSystemTime(new Date(Date.UTC(2026, 2, 4, 5, minutes)));
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    at(0);
  });

  it('asks for the key once a minute at most, whatever is posted', async () => {
    const keys = newKeys();
    const spy = mockFetch().mockImplementation(() =>
      Promise.resolve(keyAnswer(keys)),
    );
    const provider = make();
    const forged = () => provider.parseWebhook(hook(newKeys()));
    const refused = async (count: number) => {
      const results = await Promise.allSettled(
        Array.from({ length: count }, forged),
      );
      for (const result of results) {
        expect(result).toMatchObject({
          status: 'rejected',
          reason: expect.any(InvalidWebhookError),
        });
      }
    };
    await refused(5);
    await refused(1);
    expect(spy).toHaveBeenCalledTimes(1);
    // A real webhook still passes, with the key it has.
    await provider.parseWebhook(hook(keys));
    expect(spy).toHaveBeenCalledTimes(1);
    at(1);
    await refused(3);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('accepts a new key without a restart', async () => {
    const [before, after] = [newKeys(), newKeys()];
    const spy = mockFetch()
      .mockResolvedValueOnce(keyAnswer(before))
      .mockResolvedValueOnce(keyAnswer(after));
    const provider = make();
    await provider.parseWebhook(hook(before));
    at(5);
    // Both wait for the one request that brings the new key.
    const events = await Promise.all([
      provider.parseWebhook(hook(after)),
      provider.parseWebhook(hook(after)),
    ]);
    expect(events.map((e) => e.outcome)).toEqual(['completed', 'completed']);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('answers with an error, not a refusal, while the key cannot be loaded', async () => {
    const [before, after] = [newKeys(), newKeys()];
    const spy = mockFetch().mockRejectedValueOnce(new Error('offline'));
    const provider = make();
    await expect(provider.parseWebhook(hook(before))).rejects.toThrow(
      'offline',
    );
    // Not asked again within the minute, and still not called wrong.
    await expect(provider.parseWebhook(hook(before))).rejects.toThrow(
      /key is not available/,
    );
    expect(spy).toHaveBeenCalledTimes(1);

    at(1);
    spy.mockResolvedValueOnce(keyAnswer(before));
    await provider.parseWebhook(hook(before));

    // The key changed and the request for it failed: it may be a real one.
    at(2);
    spy.mockResolvedValueOnce(json({ errCode: 'TMR', errText: 'slow' }, 429));
    await expect(provider.parseWebhook(hook(after))).rejects.toThrow(/429/);
    await expect(provider.parseWebhook(hook(after))).rejects.toThrow(
      /key is not available/,
    );
    await provider.parseWebhook(hook(before));
  });

  it('refuses a key that is not an EC key', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = rsa.publicKey.export({ type: 'spki', format: 'pem' });
    answer({ key: Buffer.from(pem).toString('base64') });
    await expect(make().parseWebhook(hook(newKeys()))).rejects.toThrow(
      /not an EC key/,
    );
  });
});

describe('MonobankProvider.fetchStatus', () => {
  const payment = { paymentId: PAYMENT_ID, providerRef: INVOICE_ID };

  it('asks for the invoice by its id', async () => {
    const spy = answer(invoice());
    expect(await make().fetchStatus(payment)).toEqual({
      status: 'completed',
      providerRef: INVOICE_ID,
      amount: 12345n,
      currency: 'UAH',
    });
    const { url, init } = sent(spy);
    expect(url).toBe(
      `https://mono.test/api/merchant/invoice/status?invoiceId=${INVOICE_ID}`,
    );
    expect(init.headers).toEqual({ 'x-token': TOKEN });
  });

  it('does not know an attempt without an invoice, asking nothing', async () => {
    const spy = mockFetch();
    expect(
      await make().fetchStatus({ paymentId: PAYMENT_ID, providerRef: null }),
    ).toEqual({ status: 'not_found' });
    expect(spy).not.toHaveBeenCalled();
  });

  it.each(['created', 'processing', 'hold', 'something_new'])(
    'leaves %s pending',
    async (status) => {
      answer(invoice({ status }));
      expect(await make().fetchStatus(payment)).toEqual({ status: 'pending' });
    },
  );

  it.each(['failure', 'expired', 'reversed'])('fails %s', async (status) => {
    answer(invoice({ status }));
    expect(await make().fetchStatus(payment)).toEqual({
      status: 'failed',
      providerRef: INVOICE_ID,
      reason: `status ${status}`,
    });
  });

  it('tells an unknown invoice from an error', async () => {
    answer({ errCode: 'NOT_FOUND', errText: 'invoice not found' }, 404);
    expect(await make().fetchStatus(payment)).toEqual({ status: 'not_found' });
    mockFetch().mockResolvedValue(new Response('nothing', { status: 404 }));
    await expect(make().fetchStatus(payment)).rejects.toThrow(/404/);
    answer({ errCode: 'INTERNAL_ERROR' }, 500);
    await expect(make().fetchStatus(payment)).rejects.toThrow(/500/);
    answer(invoice({ amount: undefined }));
    await expect(make().fetchStatus(payment)).rejects.toThrow(
      /no amount or currency/,
    );
    answer({});
    await expect(make().fetchStatus(payment)).rejects.toThrow(/not readable/);
  });
});

describe('MonobankProvider refunds', () => {
  const refund = {
    refundId: REFUND_ID,
    paymentId: PAYMENT_ID,
    providerRef: INVOICE_ID,
    amount: 500n,
    currency: 'UAH',
  };

  it('cancels a part of the invoice under our refund id', async () => {
    const spy = answer({ status: 'success' });
    expect(await make().refund(refund)).toEqual({
      status: 'completed',
      providerRef: null,
    });
    const { url, body } = sent(spy);
    expect(url).toBe('https://mono.test/api/merchant/invoice/cancel');
    expect(body).toEqual({
      invoiceId: INVOICE_ID,
      extRef: REFUND_ID,
      amount: 500,
    });
  });

  it('fails only on a clear refusal', async () => {
    answer({ status: 'failure' });
    expect(await make().refund(refund)).toMatchObject({ status: 'failed' });
    answer({ errCode: 'BAD_REQUEST', errText: 'amount too big' }, 400);
    expect(await make().refund(refund)).toEqual({
      status: 'failed',
      reason: 'BAD_REQUEST: amount too big',
    });
    expect(await make().refund({ ...refund, providerRef: null })).toMatchObject(
      { status: 'failed' },
    );
  });

  it('throws when the outcome is unknown', async () => {
    answer({ status: 'processing' });
    await expect(make().refund(refund)).rejects.toThrow(/not final/);
    answer({});
    await expect(make().refund(refund)).rejects.toThrow(/not final/);
    answer({ errCode: 'INTERNAL_ERROR', errText: 'x' }, 500);
    await expect(make().refund(refund)).rejects.toThrow(/500/);
    // A proxy between us and monobank, not monobank's refusal.
    mockFetch().mockResolvedValue(new Response('<html>', { status: 403 }));
    await expect(make().refund(refund)).rejects.toThrow(/403/);
    mockFetch().mockRejectedValue(new Error('timeout'));
    await expect(make().refund(refund)).rejects.toThrow('timeout');
  });

  it('finds the outcome of a refund in the cancel list', async () => {
    const item = (extra: object) => ({
      status: 'success',
      amount: 500,
      ccy: 980,
      extRef: REFUND_ID,
      ...extra,
    });
    const status = async (cancelList: unknown) => {
      answer(invoice({ cancelList }));
      return make().fetchRefundStatus(refund);
    };
    expect(
      await status([
        item({ extRef: 'another', status: 'failure' }),
        item({ rrn: '060189181768', approvalCode: '662476' }),
      ]),
    ).toEqual({ status: 'completed', providerRef: '060189181768' });
    expect(await status([item({ status: 'failure' })])).toEqual({
      status: 'failed',
      reason: 'status failure',
    });
    for (const unknown of [
      undefined,
      [],
      [null],
      [item({ extRef: 'another' })],
      [item({ status: 'processing' })],
    ]) {
      expect(await status(unknown)).toEqual({ status: 'unknown' });
    }
    await expect(status([item({ amount: 499 })])).rejects.toThrow(
      /another amount/,
    );
    answer({ errCode: 'NOT_FOUND' }, 404);
    await expect(make().fetchRefundStatus(refund)).rejects.toThrow(/404/);
    expect(
      await make().fetchRefundStatus({ ...refund, providerRef: null }),
    ).toEqual({ status: 'unknown' });
  });
});
