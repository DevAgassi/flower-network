import { createHash } from 'node:crypto';
import { LiqPayProvider } from './liqpay-payment.provider.js';
import { InvalidWebhookError } from './payment-provider.js';

const PRIVATE = 'priv_key';
const PAYMENT_ID = '01a240f5-75c2-745f-9cb3-3e8aae128adb';

const make = (sandbox = false) =>
  new LiqPayProvider({
    publicKey: 'pub_key',
    privateKey: PRIVATE,
    sandbox,
    apiPublicUrl: 'https://api.example.com',
  });

/** The signature as the LiqPay docs define it, computed without the provider. */
const sign = (data: string, key = PRIVATE) =>
  createHash('sha1')
    .update(key + data + key)
    .digest('base64');
const encode = (params: Record<string, unknown>) =>
  Buffer.from(JSON.stringify(params)).toString('base64');
const hook = (params: Record<string, unknown>, key = PRIVATE) => {
  const data = encode(params);
  return { headers: {}, body: { data, signature: sign(data, key) } };
};

describe('LiqPayProvider.createPayment', () => {
  const input = {
    paymentId: PAYMENT_ID,
    orderNumber: 'R123',
    amount: 12345n,
    currency: 'UAH',
    expiresAt: new Date('2026-03-04T05:06:07.890Z'),
    returnUrl: 'https://shop.example.com/uk/orders/tok?payment=return',
    language: 'uk-UA',
  };

  const decode = async (overrides: Partial<typeof input> = {}, p = make()) => {
    const result = await p.createPayment({ ...input, ...overrides });
    if (result.status !== 'pending') throw new Error('expected pending');
    const url = new URL(result.redirectUrl);
    const data = url.searchParams.get('data')!;
    return {
      result,
      url,
      data,
      params: JSON.parse(Buffer.from(data, 'base64').toString()),
    };
  };

  it('builds a signed checkout link without a network call', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { result, url, data, params } = await decode();
    expect(result.providerRef).toBe(PAYMENT_ID);
    expect(url.origin + url.pathname).toBe(
      'https://www.liqpay.ua/api/3/checkout',
    );
    expect(url.searchParams.get('signature')).toBe(sign(data));
    expect(params).toEqual({
      version: 3,
      public_key: 'pub_key',
      action: 'pay',
      amount: 123.45,
      currency: 'UAH',
      description: 'Order R123',
      order_id: PAYMENT_ID,
      result_url: input.returnUrl,
      server_url: 'https://api.example.com/payments/webhooks/liqpay',
      language: 'uk',
      expired_date: '2026-03-04 05:06:07',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('sends amounts as numbers in major units', async () => {
    expect((await decode({ amount: 5n })).params.amount).toBe(0.05);
    expect((await decode({ amount: 100n })).params.amount).toBe(1);
    expect((await decode({ amount: 1000000n })).params.amount).toBe(10000);
    expect((await decode({ amount: 999999999999n })).params.amount).toBe(
      9999999999.99,
    );
  });

  it('picks the checkout language and the sandbox flag', async () => {
    expect((await decode({ language: 'en-GB' })).params.language).toBe('en');
    expect((await decode({ language: 'pl' })).params.language).toBe('en');
    expect((await decode()).params).not.toHaveProperty('sandbox');
    expect((await decode({}, make(true))).params.sandbox).toBe(1);
  });
});

describe('LiqPayProvider.parseWebhook', () => {
  const base = {
    order_id: PAYMENT_ID,
    payment_id: 4242,
    amount: 123.45,
    currency: 'UAH',
  };

  it('verifies the signature and reads the event', () => {
    const event = make().parseWebhook(hook({ ...base, status: 'success' }));
    expect(event).toMatchObject({
      eventKey: '4242:success',
      paymentId: PAYMENT_ID,
      status: 'success',
      outcome: 'completed',
      providerRef: '4242',
      amount: 12345n,
      currency: 'UAH',
    });
    expect(event.payload).toMatchObject({ order_id: PAYMENT_ID });
  });

  it('rejects a wrong key, a tampered body and malformed requests', () => {
    const p = make();
    const good = hook({ ...base, status: 'success' });
    expect(() =>
      p.parseWebhook(hook({ ...base, status: 'success' }, 'x')),
    ).toThrow(InvalidWebhookError);
    expect(() =>
      p.parseWebhook({
        headers: {},
        body: { ...good.body, data: encode({ ...base, status: 'failure' }) },
      }),
    ).toThrow(InvalidWebhookError);
    for (const body of [undefined, null, {}, { data: 'a' }, 'text', []]) {
      expect(() => p.parseWebhook({ headers: {}, body })).toThrow(
        InvalidWebhookError,
      );
    }
    const notJson = Buffer.from('not json').toString('base64');
    expect(() =>
      p.parseWebhook({
        headers: {},
        body: { data: notJson, signature: sign(notJson) },
      }),
    ).toThrow(InvalidWebhookError);
    const noStatus = encode({ order_id: PAYMENT_ID });
    expect(() =>
      p.parseWebhook({
        headers: {},
        body: { data: noStatus, signature: sign(noStatus) },
      }),
    ).toThrow(InvalidWebhookError);
  });

  it.each([
    ['success', 'completed'],
    ['failure', 'failed'],
    ['error', 'failed'],
    ['reversed', 'ignored'],
    ['subscribed', 'ignored'],
    ['unsubscribed', 'ignored'],
    ['sandbox', 'ignored'],
    ['processing', 'pending'],
    ['wait_accept', 'pending'],
    ['3ds_verify', 'pending'],
    ['hold_wait', 'pending'],
    ['invoice_wait', 'pending'],
    ['prepared', 'pending'],
    ['try_again', 'pending'],
  ])('maps %s to %s', (status, outcome) => {
    expect(make().parseWebhook(hook({ ...base, status })).outcome).toBe(
      outcome,
    );
  });

  it('counts the sandbox status as paid only in sandbox mode', () => {
    const event = make(true).parseWebhook(hook({ ...base, status: 'sandbox' }));
    expect(event.outcome).toBe('completed');
  });

  it('keeps the provider text as the failure reason, not the payload', () => {
    const event = make().parseWebhook(
      hook({
        ...base,
        status: 'failure',
        err_code: 'card_declined',
        err_description: 'Card declined',
        sender_phone: '+380000000000',
      }),
    );
    expect(event.reason).toBe('Card declined');
    expect(make().parseWebhook(hook({ ...base, status: 'error' })).reason).toBe(
      'status error',
    );
  });

  it('parses amounts exactly', () => {
    const amountOf = (amount: unknown) =>
      make().parseWebhook(hook({ ...base, status: 'success', amount })).amount;
    expect(amountOf(100)).toBe(10000n);
    expect(amountOf(100.5)).toBe(10050n);
    expect(amountOf('100.50')).toBe(10050n);
    expect(amountOf('0.05')).toBe(5n);
    expect(amountOf(0.1)).toBe(10n);
    // A success is never settled without the amount check.
    expect(() => amountOf(undefined)).toThrow(InvalidWebhookError);
    expect(
      make().parseWebhook(
        hook({ ...base, status: 'failure', amount: undefined }),
      ).amount,
    ).toBeNull();
    expect(() =>
      make().parseWebhook(
        hook({ ...base, status: 'success', currency: undefined }),
      ),
    ).toThrow(InvalidWebhookError);
    for (const bad of ['abc', '1.234', -1, '', {}, '1e3']) {
      expect(() => amountOf(bad)).toThrow(InvalidWebhookError);
    }
  });

  it('falls back to order_id for the key and treats a non-UUID order as unknown', () => {
    const event = make().parseWebhook(
      hook({ status: 'failure', order_id: 'ORDER-1' }),
    );
    expect(event).toMatchObject({
      eventKey: 'ORDER-1:failure',
      paymentId: null,
      providerRef: null,
      amount: null,
      currency: null,
    });
    expect(() => make().parseWebhook(hook({ status: 'success' }))).toThrow(
      InvalidWebhookError,
    );
  });
});

describe('LiqPayProvider.fetchStatus', () => {
  const answer = (body: unknown, status = 200) =>
    vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(body), { status }));

  afterEach(() => vi.restoreAllMocks());

  it('posts a signed status request', async () => {
    const fetchSpy = answer({
      result: 'ok',
      status: 'success',
      payment_id: 7,
      amount: 123.45,
      currency: 'uah',
    });
    expect(await make().fetchStatus({ paymentId: PAYMENT_ID })).toEqual({
      status: 'completed',
      providerRef: '7',
      amount: 12345n,
      currency: 'UAH',
    });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://www.liqpay.ua/api/request');
    const form = new URLSearchParams(init!.body as string);
    expect(form.get('signature')).toBe(sign(form.get('data')!));
    expect(
      JSON.parse(Buffer.from(form.get('data')!, 'base64').toString()),
    ).toEqual({
      version: 3,
      public_key: 'pub_key',
      action: 'status',
      order_id: PAYMENT_ID,
    });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it('maps statuses', async () => {
    answer({
      result: 'ok',
      status: 'failure',
      payment_id: 8,
      err_description: 'Declined',
    });
    expect(await make().fetchStatus({ paymentId: PAYMENT_ID })).toEqual({
      status: 'failed',
      providerRef: '8',
      reason: 'Declined',
    });
    answer({ result: 'ok', status: 'wait_accept' });
    expect(await make().fetchStatus({ paymentId: PAYMENT_ID })).toEqual({
      status: 'pending',
    });
    answer({ result: 'ok', status: 'sandbox' });
    expect(await make().fetchStatus({ paymentId: PAYMENT_ID })).toEqual({
      status: 'pending',
    });
    answer({
      result: 'ok',
      status: 'sandbox',
      payment_id: 9,
      amount: 10,
      currency: 'UAH',
    });
    expect(await make(true).fetchStatus({ paymentId: PAYMENT_ID })).toEqual({
      status: 'completed',
      providerRef: '9',
      amount: 1000n,
      currency: 'UAH',
    });
    answer({ result: 'ok', status: 'success', payment_id: 10 });
    await expect(make().fetchStatus({ paymentId: PAYMENT_ID })).rejects.toThrow(
      /no amount or currency/,
    );
  });

  it('answers not_found for an unknown order', async () => {
    answer({ result: 'error', status: 'error', err_code: 'payment_not_found' });
    expect(await make().fetchStatus({ paymentId: PAYMENT_ID })).toEqual({
      status: 'not_found',
    });
  });

  it('throws on HTTP errors, API errors and network failures', async () => {
    answer({}, 500);
    await expect(make().fetchStatus({ paymentId: PAYMENT_ID })).rejects.toThrow(
      /500/,
    );
    answer({ result: 'error', err_code: 'invalid_signature' });
    await expect(make().fetchStatus({ paymentId: PAYMENT_ID })).rejects.toThrow(
      /invalid_signature/,
    );
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    await expect(make().fetchStatus({ paymentId: PAYMENT_ID })).rejects.toThrow(
      'offline',
    );
  });
});

describe('LiqPayProvider.refund', () => {
  const input = {
    refundId: '01a240f5-75c2-745f-9cb3-3e8aae128ffe',
    paymentId: PAYMENT_ID,
    providerRef: '7',
    amount: 12345n,
    currency: 'UAH',
  };
  const answer = (body: unknown, status = 200) =>
    vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(body), { status }));

  afterEach(() => vi.restoreAllMocks());

  it('posts a signed refund request in major units, by our payment id', async () => {
    const fetchSpy = answer({
      result: 'ok',
      status: 'reversed',
      payment_id: 7,
    });
    expect(await make().refund(input)).toEqual({
      status: 'completed',
      providerRef: '7',
    });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://www.liqpay.ua/api/request');
    const form = new URLSearchParams(init!.body as string);
    expect(form.get('signature')).toBe(sign(form.get('data')!));
    expect(
      JSON.parse(Buffer.from(form.get('data')!, 'base64').toString()),
    ).toEqual({
      version: 3,
      public_key: 'pub_key',
      action: 'refund',
      order_id: PAYMENT_ID,
      amount: 123.45,
    });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it('completes on ok without a status or a payment id', async () => {
    answer({ result: 'ok' });
    expect(await make().refund(input)).toEqual({
      status: 'completed',
      providerRef: null,
    });
  });

  it('fails on an error answer with the provider text as the reason', async () => {
    answer({
      result: 'error',
      status: 'error',
      err_code: 'refund_amount_err',
      err_description: 'Amount is too big',
    });
    expect(await make().refund(input)).toEqual({
      status: 'failed',
      reason: 'Amount is too big',
    });
    answer({ result: 'error', err_code: 'payment_not_found' });
    expect(await make().refund(input)).toEqual({
      status: 'failed',
      reason: 'payment_not_found',
    });
    answer({ result: 'ok', status: 'failure' });
    expect(await make().refund(input)).toEqual({
      status: 'failed',
      reason: 'status failure',
    });
  });

  it('throws when the outcome is unknown: HTTP error, timeout, unreadable body', async () => {
    answer({}, 500);
    await expect(make().refund(input)).rejects.toThrow(/500/);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new DOMException('timed out', 'TimeoutError'),
    );
    await expect(make().refund(input)).rejects.toThrow('timed out');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<html>', { status: 200 }),
    );
    await expect(make().refund(input)).rejects.toThrow(/not readable/);
    answer({ unexpected: true });
    await expect(make().refund(input)).rejects.toThrow(/not final/);
  });

  it('completes on success, and throws on an ok whose status is still in progress', async () => {
    answer({ result: 'ok', status: 'success', payment_id: 7 });
    expect(await make().refund(input)).toEqual({
      status: 'completed',
      providerRef: '7',
    });
    for (const status of ['processing', 'wait_reserve', 'wait_accept']) {
      answer({ result: 'ok', status });
      await expect(make().refund(input)).rejects.toThrow(/not final/);
    }
  });
});
