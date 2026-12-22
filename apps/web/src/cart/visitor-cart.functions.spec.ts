import { beforeEach, describe, expect, it, vi } from 'vitest';

// The server functions that open, order or leave a cart (IAM-07), run as plain
// functions: what they send to the API and what they do with the two cookies.

vi.mock('@tanstack/react-start', () => {
  const builder = {
    validator: () => builder,
    handler: (run: unknown) => run,
  };
  return { createServerFn: () => builder };
});

vi.mock('#/env.server', () => ({
  getServerEnv: () => ({ SITE_URL: 'https://shop.test' }),
}));
vi.mock('#/i18n/money.server', () => ({
  moneyFormatter: async () => (amount: string) => amount,
}));
vi.mock('#/i18n/network-settings', () => ({
  getNetworkSettings: async () => ({ timeZone: 'UTC' }),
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

interface Answer {
  status: number;
  data?: unknown;
  error?: unknown;
}
const api = vi.hoisted(() => ({
  /** `METHOD path` with the token the call was made with. */
  calls: [] as [call: string, token: string | null][],
  bodies: [] as unknown[],
  answers: [] as Answer[],
}));
vi.mock('#/lib/visitor-api.server', () => {
  const method =
    (name: string) =>
    async (
      path: string,
      options: {
        params?: { header?: Record<string, string> };
        body?: unknown;
      } = {},
    ) => {
      const tokens = Object.values(options.params?.header ?? {});
      api.calls.push([`${name} ${path}`, tokens.join('+') || null]);
      api.bodies.push(options.body);
      const answer = api.answers.shift();
      if (!answer) throw new Error(`No answer for ${name} ${path}`);
      return {
        data: answer.data,
        error: answer.error,
        response: new Response(null, { status: answer.status }),
      };
    };
  return {
    visitorApi: () => ({
      GET: method('GET'),
      POST: method('POST'),
      PUT: method('PUT'),
      DELETE: method('DELETE'),
    }),
  };
});

import { deleteAccount, signOut } from '#/account/account.functions';
import { placeOrder } from '#/checkout/checkout.functions';
import { setCartItem } from './cart.functions';

const CART = 'flower_cart';
const CUSTOMER = 'flower_customer';
const cart = (id: string) => ({
  id,
  revision: 'r1',
  items: [],
  adjustments: [],
  itemTotal: '0',
  adjustmentTotal: '0',
  promoTotal: '0',
  shipmentTotal: '0',
  total: '0',
});

beforeEach(() => {
  cookies.sent = {};
  cookies.dropped = [];
  cookies.stored = {};
  api.calls = [];
  api.bodies = [];
  api.answers = [];
});

describe('setCartItem', () => {
  const add = () =>
    setCartItem({ data: { locale: 'en', variantId: 'v', qty: 2 } });
  const PUT = 'PUT /cart/items/{variantId}';

  it('opens a guest cart for a visitor without one', async () => {
    api.answers = [
      { status: 201, data: { token: 'new', cart: cart('1') } },
      { status: 200, data: cart('1') },
    ];

    expect(await add()).toMatchObject({ ok: true, cart: { id: '1' } });
    expect(api.calls).toEqual([
      ['POST /cart', null],
      [PUT, 'new'],
    ]);
    expect(cookies.stored).toEqual({ [CART]: 'new' });
  });

  it('opens the cart of the account again when it was ordered elsewhere', async () => {
    cookies.sent = { [CUSTOMER]: 'c' };
    api.answers = [
      { status: 404 },
      { status: 201, data: { token: null, cart: cart('2') } },
      { status: 200, data: cart('2') },
    ];

    expect(await add()).toMatchObject({ ok: true, cart: { id: '2' } });
    expect(api.calls).toEqual([
      [PUT, 'c'],
      ['POST /cart', 'c'],
      [PUT, 'c'],
    ]);
    expect(cookies.dropped).toEqual([]);
    expect(cookies.stored).toEqual({});
  });

  it('goes on with a guest cart when the session has ended', async () => {
    cookies.sent = { [CUSTOMER]: 'c' };
    api.answers = [
      { status: 401 },
      { status: 401 },
      { status: 201, data: { token: 'new', cart: cart('3') } },
      { status: 200, data: cart('3') },
    ];

    expect(await add()).toMatchObject({ ok: true, cart: { id: '3' } });
    expect(api.calls).toEqual([
      [PUT, 'c'],
      ['POST /cart', 'c'],
      ['POST /cart', null],
      [PUT, 'new'],
    ]);
    expect(cookies.dropped).toEqual([CUSTOMER]);
    expect(cookies.stored).toEqual({ [CART]: 'new' });
  });
});

describe('placeOrder', () => {
  const seen = { id: 'cart-1', revision: 'r1' };
  const place = () =>
    placeOrder({
      data: {
        locale: 'en',
        cart: seen,
        contact: { name: 'Olena', phone: '+380501112233' },
        shipment: { method: 'pickup' },
        paymentMethod: 'in_store',
      },
    });
  const placed = {
    status: 201,
    data: { token: 'order', order: { paymentMethod: 'in_store' } },
  };

  it('orders the cart on the page and drops the cookie of a guest cart', async () => {
    cookies.sent = { [CART]: 'g' };
    api.answers = [placed];

    expect(await place()).toEqual({
      ok: true,
      orderToken: 'order',
      paymentMethod: 'in_store',
    });
    expect(api.calls).toEqual([['POST /orders', 'g']]);
    expect(api.bodies).toMatchObject([{ cart: seen }]);
    expect(cookies.dropped).toEqual([CART]);
  });

  it('keeps the customer signed in', async () => {
    cookies.sent = { [CUSTOMER]: 'c' };
    api.answers = [placed];

    expect(await place()).toMatchObject({ ok: true });
    expect(api.calls).toEqual([['POST /orders', 'c']]);
    expect(cookies.dropped).toEqual([]);
  });

  it('asks to sign in again when the session has ended', async () => {
    cookies.sent = { [CUSTOMER]: 'c' };
    api.answers = [{ status: 401, error: { message: 'Sign in required' } }];

    expect(await place()).toMatchObject({ ok: false, error: 'signed_out' });
    expect(cookies.dropped).toEqual([CUSTOMER]);
  });

  it.each([
    ['another revision', 409, { code: 'CART_CHANGED', message: 'Changed' }],
    ['a cart that is gone', 404, { message: 'Cart not found' }],
  ])('shows the cart again for %s', async (_, status, error) => {
    cookies.sent = { [CUSTOMER]: 'c' };
    api.answers = [{ status, error }];

    expect(await place()).toMatchObject({ ok: false, error: 'cart_changed' });
    expect(cookies.dropped).toEqual([]);
  });

  it('shows the cart again when the visitor has none', async () => {
    expect(await place()).toMatchObject({ ok: false, error: 'cart_changed' });
    expect(api.calls).toEqual([]);
  });
});

describe('signOut', () => {
  const LOGOUT = 'POST /customer-auth/logout';

  it('ends the session', async () => {
    cookies.sent = { [CUSTOMER]: 'c' };
    api.answers = [{ status: 204 }];

    await signOut();
    expect(api.calls).toEqual([[LOGOUT, 'c']]);
    expect(cookies.dropped).toEqual([CUSTOMER]);
  });

  it('first moves a guest cart that is still there into the account', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 200, data: {} }, { status: 204 }];

    await signOut();
    expect(api.calls).toEqual([
      ['POST /cart/merge', 'g+c'],
      [LOGOUT, 'c'],
    ]);
    expect(cookies.dropped).toEqual([CART, CUSTOMER]);
  });

  it('signs out and keeps the guest cart when it cannot be moved', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 500 }, { status: 204 }];

    await signOut();
    expect(api.calls.at(-1)).toEqual([LOGOUT, 'c']);
    expect(cookies.dropped).toEqual([CUSTOMER]);
  });
});

describe('deleteAccount', () => {
  it.each([
    ['clears both cookies', 204, [CUSTOMER, CART]],
    ['leaves the guest cart when the session had ended', 401, [CUSTOMER]],
  ])('%s', async (_, status, dropped) => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status }];

    await deleteAccount();
    expect(api.calls).toEqual([['DELETE /customers/me', 'c']]);
    expect(cookies.dropped).toEqual(dropped);
  });

  it('clears nothing when the account was not deleted', async () => {
    cookies.sent = { [CART]: 'g', [CUSTOMER]: 'c' };
    api.answers = [{ status: 500 }];

    await expect(deleteAccount()).rejects.toThrow('/customers/me');
    expect(cookies.dropped).toEqual([]);
  });
});
