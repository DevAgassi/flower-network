import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#/env.server', () => ({
  getServerEnv: () => ({ SITE_URL: 'https://shop.test' }),
}));

const cookies = vi.hoisted(() => ({
  sent: {} as Record<string, string | undefined>,
  dropped: [] as string[],
  stored: {} as Record<string, string>,
}));

vi.mock('@tanstack/react-start/server', () => ({
  getCookie: (name: string) => cookies.sent[name],
  setCookie: (name: string, value: string) => {
    cookies.stored[name] = value;
  },
  deleteCookie: (name: string) => {
    cookies.dropped.push(name);
  },
  setResponseHeader: () => undefined,
}));

interface Call {
  path: string;
  headers: Record<string, string>;
  body: unknown;
}
const api = vi.hoisted(() => ({
  calls: [] as unknown[],
  answers: [] as { status: number; data?: unknown }[],
}));

vi.mock('#/lib/visitor-api.server', () => ({
  visitorApi: () => ({
    POST: async (
      path: string,
      options: { params?: { header?: object }; body?: unknown },
    ) => {
      api.calls.push({
        path,
        headers: options.params?.header ?? {},
        body: options.body,
      });
      const { status, data } = api.answers.shift()!;
      return { data, response: new Response(null, { status }) };
    },
  }),
}));

import {
  cartAccess,
  cartGone,
  cartHeaders,
  openCart,
  sessionEnded,
} from './cart-access.server';

const CART = 'flower_cart';
const CUSTOMER = 'flower_customer';
const guest = { kind: 'guest', token: 'g' } as const;
const customer = { kind: 'customer', token: 'c' } as const;
const calls = () => api.calls as Call[];

beforeEach(() => {
  cookies.sent = {};
  cookies.dropped = [];
  cookies.stored = {};
  api.calls = [];
  api.answers = [];
});

describe('cartAccess', () => {
  it('is null for a visitor without cookies', async () => {
    expect(await cartAccess()).toBeNull();
  });

  it('is the cookie that is there, without a call', async () => {
    cookies.sent = { [CART]: 'g' };
    expect(await cartAccess()).toEqual(guest);
    cookies.sent = { [CUSTOMER]: 'c' };
    expect(await cartAccess()).toEqual(customer);
    expect(calls()).toEqual([]);
  });

  it('moves the guest cart into the account and drops its cookie', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 200, data: {} }];

    expect(await cartAccess()).toEqual(customer);
    expect(calls()).toMatchObject([
      {
        path: '/cart/merge',
        headers: { 'X-Cart-Token': 'g', 'X-Customer-Token': 'c' },
      },
    ]);
    expect(cookies.dropped).toEqual([CART]);
  });

  it('drops a cookie that is not a cart token', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 400 }];

    expect(await cartAccess()).toEqual(customer);
    expect(cookies.dropped).toEqual([CART]);
  });

  it('goes on with the guest cart when the session has ended', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 401 }];

    expect(await cartAccess()).toEqual(guest);
    expect(cookies.dropped).toEqual([CUSTOMER]);
  });

  it('keeps both cookies when the merge failed', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 500 }];

    await expect(cartAccess()).rejects.toThrow('/cart/merge responded 500');
    expect(cookies.dropped).toEqual([]);
  });
});

describe('cartHeaders', () => {
  it('sends exactly one token', () => {
    expect(cartHeaders(guest)).toEqual({ 'X-Cart-Token': 'g' });
    expect(cartHeaders(customer)).toEqual({ 'X-Customer-Token': 'c' });
  });
});

describe('cartGone and sessionEnded', () => {
  it.each([
    [guest, 404, true, [CART]],
    [guest, 400, true, [CART]],
    [guest, 401, false, []],
    [guest, 500, false, []],
    // The account's cart was ordered; the customer stays signed in.
    [customer, 404, true, []],
    [customer, 401, true, [CUSTOMER]],
    [customer, 400, false, []],
    [customer, 500, false, []],
  ])('%o with %i: gone %s, drops %j', (access, status, gone, dropped) => {
    expect(cartGone(access, status)).toBe(gone);
    expect(cookies.dropped).toEqual(dropped);
  });

  it('ends only the session of a customer', () => {
    expect(sessionEnded(guest, 401)).toBe(false);
    expect(sessionEnded(customer, 404)).toBe(false);
    expect(cookies.dropped).toEqual([]);
    expect(sessionEnded(customer, 401)).toBe(true);
    expect(cookies.dropped).toEqual([CUSTOMER]);
  });
});

describe('openCart', () => {
  it('creates a guest cart and keeps its token in the cookie', async () => {
    api.answers = [{ status: 201, data: { token: 'new', cart: { id: '1' } } }];

    expect(await openCart(guest, 'store')).toEqual({
      cart: { id: '1' },
      access: { kind: 'guest', token: 'new' },
    });
    // The old token is of a gone cart: it is not sent.
    expect(calls()).toEqual([
      { path: '/cart', headers: {}, body: { locationId: 'store' } },
    ]);
    expect(cookies.stored).toEqual({ [CART]: 'new' });
  });

  it('opens the cart of the account without a cookie', async () => {
    api.answers = [{ status: 201, data: { token: null, cart: { id: '1' } } }];

    expect(await openCart(customer)).toEqual({
      cart: { id: '1' },
      access: customer,
    });
    expect(calls()).toEqual([
      { path: '/cart', headers: { 'X-Customer-Token': 'c' }, body: {} },
    ]);
    expect(cookies.stored).toEqual({});
  });

  it('gives a guest cart when the session has ended', async () => {
    api.answers = [
      { status: 401 },
      { status: 201, data: { token: 'new', cart: { id: '1' } } },
    ];

    expect(await openCart(customer)).toEqual({
      cart: { id: '1' },
      access: { kind: 'guest', token: 'new' },
    });
    expect(cookies.dropped).toEqual([CUSTOMER]);
    expect(cookies.stored).toEqual({ [CART]: 'new' });
  });

  it('returns the status of a refusal', async () => {
    api.answers = [{ status: 404 }];

    expect(await openCart(null, 'closed')).toEqual({ cart: null, status: 404 });
  });
});
