import { createHmac } from 'node:crypto';
import { InvalidWebhookError } from './payment-provider.js';
import { WayForPayProvider } from './wayforpay-payment.provider.js';

const KEY = 'secret-key';
const PAYMENT_ID = '01a240f5-75c2-745f-9cb3-3e8aae128adb';
const REFUND_ID = '01a240f5-75c2-745f-9cb3-3e8aae128adc';

const options = {
  merchantAccount: 'shop_example_com',
  secretKey: KEY,
  merchantDomain: 'shop.example.com',
  apiUrl: 'https://api.wfp.test/api',
  payUrl: 'https://secure.wfp.test/pay',
  apiPublicUrl: 'https://api.example.com',
};
const make = () => new WayForPayProvider(options);

const sign = (values: unknown[], key = KEY) =>
  createHmac('md5', key).update(values.join(';'), 'utf8').digest('hex');

const mockFetch = () => vi.spyOn(globalThis, 'fetch');
const answer = (body: unknown, status = 200) =>
  mockFetch().mockResolvedValue(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
    }),
  );
const sent = (spy: ReturnType<typeof mockFetch>) => {
  const [url, init] = spy.mock.calls[0]!;
  return { url, init: init!, body: init!.body as string };
};

const event = (extra: Record<string, unknown> = {}) => ({
  merchantAccount: 'shop_example_com',
  orderReference: PAYMENT_ID,
  amount: 123.45,
  currency: 'UAH',
  authCode: '541963',
  cardPan: '44****1902',
  recToken: 'card-token',
  transactionStatus: 'Approved',
  reason: 'Ok',
  reasonCode: 1100,
  ...extra,
});

/** A callback signed like WayForPay does it; the parsed body is left out on purpose. */
const hook = (body: Record<string, unknown>, key = KEY) => {
  const signature = sign(
    [
      body.merchantAccount,
      body.orderReference,
      body.amount,
      body.currency,
      body.authCode,
      body.cardPan,
      body.transactionStatus,
      body.reasonCode,
    ],
    key,
  );
  return raw({ ...body, merchantSignature: signature });
};
const raw = (body: unknown) => ({
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: undefined,
  rawBody: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
});

/** Answers of the real service to its public test merchant, 2026-12-24. */
const REAL = {
  unknownOrder: {
    merchantAccount: 'test_merch_n1',
    reason: 'Order Not Found',
    reasonCode: 1127,
    orderReference: PAYMENT_ID,
    amount: '',
    currency: '',
    authCode: '',
    cardPan: '',
    transactionStatus: 'Declined',
    refundAmount: 0,
  },
  open: {
    merchantAccount: 'test_merch_n1',
    reason: 'Transaction in processing',
    reasonCode: 1131,
    orderReference: PAYMENT_ID,
    amount: 1.5,
    currency: 'UAH',
    authCode: '',
    cardPan: '',
    transactionStatus: 'InProcessing',
    refundAmount: 0,
  },
  badSignature: {
    merchantAccount: 'test_merch_n1',
    orderReference: PAYMENT_ID,
    transactionStatus: 'Declined',
    reason: 'Invalid signature',
    reasonCode: 1113,
  },
  callback:
    '{"merchantAccount":"test_merch_n1","orderReference":"aa209b7a-fb02-4a3c-a6b1-ed5858388eef","merchantSignature":"ae41fc93d683d26d96ae28c9bc34b3b4","amount":1.5,"currency":"UAH","authCode":"","email":null,"phone":null,"createdDate":1798120081,"processingDate":1798120076,"cardPan":"","cardType":null,"issuerBankCountry":null,"issuerBankName":null,"recToken":null,"transactionStatus":"Declined","reason":"Cardholder session expired","reasonCode":1124,"fee":0,"paymentSystem":"card","acquirerBankName":"WayForPay","clientName":null}',
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('WayForPayProvider.createPayment', () => {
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

  it('opens a page that ends with the payment deadline', async () => {
    const spy = answer({ url: 'https://secure.wfp.test/page?vkh=1' });
    expect(await make().createPayment(input)).toEqual({
      status: 'pending',
      providerRef: PAYMENT_ID,
      redirectUrl: 'https://secure.wfp.test/page?vkh=1',
    });
    const { url, init, body } = sent(spy);
    expect(url).toBe('https://secure.wfp.test/pay?behavior=offline');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      redirect: 'error',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const orderDate = String(Date.parse('2026-03-04T05:00:00Z') / 1000);
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({
      merchantAccount: 'shop_example_com',
      merchantDomainName: 'shop.example.com',
      merchantAuthType: 'SimpleSignature',
      merchantTransactionType: 'SALE',
      merchantTransactionSecureType: 'AUTO',
      orderReference: PAYMENT_ID,
      orderDate,
      orderTimeout: '900',
      orderLifetime: '900',
      amount: '123.45',
      currency: 'UAH',
      'productName[]': 'Order R123',
      'productCount[]': '1',
      'productPrice[]': '123.45',
      language: 'UA',
      returnUrl: input.returnUrl,
      serviceUrl: 'https://api.example.com/payments/webhooks/wayforpay',
      merchantSignature: sign([
        'shop_example_com',
        'shop.example.com',
        PAYMENT_ID,
        orderDate,
        '123.45',
        'UAH',
        'Order R123',
        '1',
        '123.45',
      ]),
    });
  });

  it('opens no page less than a minute before the deadline', async () => {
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
    await expect(make().createPayment(at(60))).rejects.toThrow(/no payment/);
  });

  it('throws the reason of a refusal and never the key', async () => {
    answer(REAL.badSignature);
    await expect(make().createPayment(input)).rejects.toThrow(
      'WayForPay opened no payment page: Invalid signature (1113)',
    );
  });

  it('throws on an HTTP error and on an answer that is not JSON', async () => {
    answer({}, 502);
    await expect(make().createPayment(input)).rejects.toThrow(/answered 502/);
    answer('<html>');
    await expect(make().createPayment(input)).rejects.toThrow(/not readable/);
  });
});

describe('WayForPayProvider.parseWebhook', () => {
  it('accepts a real callback of the test merchant', () => {
    // The key is public: https://wiki.wayforpay.com/view/852472
    const provider = new WayForPayProvider({
      ...options,
      merchantAccount: 'test_merch_n1',
      secretKey: 'flk3409refn54t54t*FNJRET',
    });
    expect(provider.parseWebhook(raw(REAL.callback))).toMatchObject({
      eventKey: 'aa209b7a-fb02-4a3c-a6b1-ed5858388eef:Declined:1124',
      paymentId: 'aa209b7a-fb02-4a3c-a6b1-ed5858388eef',
      outcome: 'failed',
      amount: 150n,
      currency: 'UAH',
      reason: 'Cardholder session expired (1124)',
    });
  });

  it('reads a payment, answers a signed accept and drops the card token', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(1_700_000_000_000) });
    const parsed = make().parseWebhook(hook(event()));
    expect(parsed).toMatchObject({
      eventKey: `${PAYMENT_ID}:Approved:1100`,
      paymentId: PAYMENT_ID,
      status: 'Approved',
      outcome: 'completed',
      providerRef: PAYMENT_ID,
      amount: 12345n,
      currency: 'UAH',
      reason: undefined,
      reply: {
        orderReference: PAYMENT_ID,
        status: 'accept',
        time: 1_700_000_000,
        signature: sign([PAYMENT_ID, 'accept', 1_700_000_000]),
      },
    });
    expect(parsed.payload).toMatchObject({ cardPan: '44****1902' });
    expect(parsed.payload).not.toHaveProperty('recToken');
  });

  it('refuses a changed field, another key, another merchant and garbage', () => {
    const p = make();
    const good = JSON.parse(hook(event()).rawBody.toString());
    for (const change of [
      { amount: 1 },
      { transactionStatus: 'Refunded' },
      { orderReference: REFUND_ID },
      { merchantSignature: undefined },
      { merchantSignature: 'x' },
    ]) {
      expect(() => p.parseWebhook(raw({ ...good, ...change }))).toThrow(
        InvalidWebhookError,
      );
    }
    for (const request of [
      hook(event(), 'other-key'),
      hook(event({ merchantAccount: 'another_shop' })),
      hook(event({ transactionStatus: '' })),
      raw('not json'),
      raw('[]'),
      raw(''),
      { headers: {}, body: event() },
    ]) {
      expect(() => p.parseWebhook(request)).toThrow(InvalidWebhookError);
    }
  });

  it.each([
    ['Declined', 'failed'],
    ['Expired', 'failed'],
    ['InProcessing', 'pending'],
    ['Pending', 'pending'],
    ['WaitingAuthComplete', 'pending'],
    ['Refunded', 'ignored'],
    ['Voided', 'ignored'],
    ['RefundInProcessing', 'ignored'],
    ['Something', 'ignored'],
  ])('maps %s to %s', (transactionStatus, outcome) => {
    const parsed = make().parseWebhook(hook(event({ transactionStatus })));
    expect(parsed.outcome).toBe(outcome);
  });

  it('never settles a payment without an amount and a currency', () => {
    for (const change of [{ amount: '' }, { currency: '' }]) {
      expect(() => make().parseWebhook(hook(event(change)))).toThrow(
        InvalidWebhookError,
      );
    }
  });

  it('names no payment for a reference that is not ours', () => {
    expect(
      make().parseWebhook(hook(event({ orderReference: 'invoice-7' }))),
    ).toMatchObject({ paymentId: null, providerRef: 'invoice-7' });
  });
});

describe('WayForPayProvider.fetchStatus', () => {
  const ask = () => make().fetchStatus({ paymentId: PAYMENT_ID });

  it('asks with a signed request and reads a payment', async () => {
    const spy = answer(event());
    expect(await ask()).toEqual({
      status: 'completed',
      providerRef: PAYMENT_ID,
      amount: 12345n,
      currency: 'UAH',
    });
    const { url, body } = sent(spy);
    expect(url).toBe('https://api.wfp.test/api');
    expect(JSON.parse(body)).toEqual({
      transactionType: 'CHECK_STATUS',
      merchantAccount: 'shop_example_com',
      orderReference: PAYMENT_ID,
      merchantSignature: sign(['shop_example_com', PAYMENT_ID]),
      apiVersion: 1,
    });
  });

  it('does not take an unknown order for a declined payment', async () => {
    answer(REAL.unknownOrder);
    expect(await ask()).toEqual({ status: 'not_found' });
  });

  it('does not take a refused request or another order for a declined payment', async () => {
    answer(REAL.badSignature);
    await expect(ask()).rejects.toThrow(/Invalid signature \(1113\)/);
    answer(event({ orderReference: REFUND_ID }));
    await expect(ask()).rejects.toThrow(/status request failed/);
  });

  it('keeps an open page pending and fails a declined or expired one', async () => {
    answer(REAL.open);
    expect(await ask()).toEqual({ status: 'pending' });
    for (const transactionStatus of ['Declined', 'Expired']) {
      answer(event({ transactionStatus, reason: 'No', reasonCode: 1124 }));
      expect(await ask()).toEqual({
        status: 'failed',
        providerRef: PAYMENT_ID,
        reason: 'No (1124)',
      });
    }
  });

  it('fails a payment that went back in full, and leaves a partial one to a person', async () => {
    answer(event({ transactionStatus: 'Voided' }));
    expect(await ask()).toMatchObject({ status: 'failed' });
    answer(event({ transactionStatus: 'Refunded', refundAmount: 123.45 }));
    expect(await ask()).toMatchObject({ status: 'failed' });
    answer(event({ transactionStatus: 'Refunded', refundAmount: 23.45 }));
    await expect(ask()).rejects.toThrow(/a part of an unsettled payment/);
  });
});

describe('WayForPayProvider.refund', () => {
  const refund = () =>
    make().refund({
      refundId: REFUND_ID,
      paymentId: PAYMENT_ID,
      providerRef: PAYMENT_ID,
      amount: 5000n,
      currency: 'UAH',
    });
  const reply = (transactionStatus: string | undefined, reasonCode: number) =>
    answer({ transactionStatus, reasonCode, reason: 'Why' });

  it('sends a signed request', async () => {
    const spy = reply('Refunded', 1100);
    expect(await refund()).toEqual({ status: 'completed', providerRef: null });
    expect(JSON.parse(sent(spy).body)).toEqual({
      transactionType: 'REFUND',
      merchantAccount: 'shop_example_com',
      orderReference: PAYMENT_ID,
      amount: '50.00',
      currency: 'UAH',
      comment: `Refund ${REFUND_ID}`,
      merchantSignature: sign(['shop_example_com', PAYMENT_ID, '50.00', 'UAH']),
      apiVersion: 1,
    });
  });

  it.each(['refunded', 'Voided'])('completes on %s', async (status) => {
    reply(status, 1100);
    expect(await refund()).toMatchObject({ status: 'completed' });
  });

  it.each([
    ['Declined', 1127],
    ['Declined', 1123],
    [undefined, 1109],
  ])('fails on a clear refusal: %s %i', async (status, code) => {
    reply(status, code);
    expect(await refund()).toEqual({
      status: 'failed',
      reason: `Why (${code})`,
    });
  });

  it.each([
    ['RefundInProcessing', 1138],
    ['Declined', 1138],
    ['Declined', 1129],
    ['Declined', 1131],
    ['Refunded', 1131],
    ['InProcessing', 1131],
    [undefined, 1100],
  ])('throws when it is not final: %s %i', async (status, code) => {
    reply(status, code);
    await expect(refund()).rejects.toThrow(/not final/);
  });

  it('throws when there is no answer to read', async () => {
    answer('', 500);
    await expect(refund()).rejects.toThrow(/answered 500/);
    mockFetch().mockRejectedValue(new Error('timeout'));
    await expect(refund()).rejects.toThrow(/timeout/);
  });
});

describe('WayForPayProvider.fetchRefundedTotal', () => {
  const total = (extra: Record<string, unknown>) => {
    answer(event(extra));
    return make().fetchRefundedTotal({ paymentId: PAYMENT_ID });
  };

  it('tells the sum of the refunds', async () => {
    expect(
      await total({ transactionStatus: 'Refunded', refundAmount: 50.5 }),
    ).toBe(5050n);
    expect(
      await total({ transactionStatus: 'Approved', refundAmount: 0 }),
    ).toBe(0n);
    expect(await total({ transactionStatus: 'Voided', refundAmount: 0 })).toBe(
      12345n,
    );
  });

  it('knows no sum while a refund is in processing or the order is unknown', async () => {
    expect(
      await total({
        transactionStatus: 'RefundInProcessing',
        refundAmount: 50.5,
      }),
    ).toBeNull();
    expect(await total({ refundAmount: undefined })).toBeNull();
    answer(REAL.unknownOrder);
    expect(
      await make().fetchRefundedTotal({ paymentId: PAYMENT_ID }),
    ).toBeNull();
  });
});
