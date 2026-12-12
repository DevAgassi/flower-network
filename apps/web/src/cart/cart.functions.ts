import type { ApiSchemas } from '@flower/api-client';
import { apiClient } from '#/lib/api.server';
import { createServerFn } from '@tanstack/react-start';
import {
  deleteCookie,
  getCookie,
  setCookie,
  setResponseHeader,
} from '@tanstack/react-start/server';
import { z } from 'zod';
import { getServerEnv } from '#/env.server';
import { moneyFormatter } from '#/i18n/money.server';
import { CART_COOKIE, cartCookieOptions } from './cart-cookie';
import {
  type CartView,
  type CartWriteResult,
  type CouponWriteResult,
  MAX_LINE_QTY,
  cappedQty,
  cartWriteError,
  couponRefusal,
  toCartView,
} from './cart-logic';

// Server functions over the cart API (STF-03). The cart token lives in an
// httpOnly cookie, is read and written only here and never returned to the
// client. Every response is private: the cart is per visitor.

export type {
  CartErrorCode,
  CartLineView,
  CartView,
  CartWriteResult,
  CouponRefusal,
  CouponWriteResult,
} from './cart-logic';
export type StoreLocation = ApiSchemas['StorefrontLocation'];

const api = () => apiClient();

const localeInput = z.object({ locale: z.string().max(35) });
const variantInput = localeInput.extend({ variantId: z.uuid() });

const TOKEN_HEADER = 'X-Cart-Token';

function failed(path: string, status: number): Error {
  return new Error(`API ${path} responded ${status}`);
}

function privateResponse(): void {
  setResponseHeader('Cache-Control', 'private, no-store');
}

function storeToken(token: string): void {
  setCookie(CART_COOKIE, token, cartCookieOptions(getServerEnv().SITE_URL));
}

function dropToken(): void {
  deleteCookie(CART_COOKIE, { path: '/' });
}

/** Creates a cart (optionally with a store), keeps its token in the cookie. */
async function createCart(
  locationId?: string,
): Promise<{ cart: ApiSchemas['Cart']; token: string } | { status: number }> {
  const { data, response } = await api().POST('/cart', {
    body: locationId ? { locationId } : {},
  });
  if (!data) return { status: response.status };
  storeToken(data.token);
  return { cart: data.cart, token: data.token };
}

async function view(
  cart: ApiSchemas['Cart'],
  locale: string,
): Promise<CartView> {
  return toCartView(cart, await moneyFormatter(locale));
}

/** The visitor's cart; null without a cookie or when the API forgot the cart (the cookie is then cleared). */
export const getCart = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<CartView | null> => {
    privateResponse();
    const token = getCookie(CART_COOKIE);
    if (!token) return null;
    const { data: cart, response } = await api().GET('/cart', {
      params: { header: { [TOKEN_HEADER]: token } },
    });
    if (response.status === 404 || response.status === 400) {
      dropToken();
      return null;
    }
    if (!cart) throw failed('/cart', response.status);
    return view(cart, data.locale);
  });

/**
 * Sets the quantity of a line (1–99), creating the cart when the visitor has
 * none or the old one is gone.
 */
async function putItem(
  locale: string,
  variantId: string,
  qty: number,
): Promise<CartWriteResult> {
  const put = (token: string) =>
    api().PUT('/cart/items/{variantId}', {
      params: { path: { variantId }, header: { [TOKEN_HEADER]: token } },
      body: { qty },
    });
  const fresh = async (): Promise<string> => {
    const created = await createCart();
    if (!('cart' in created)) throw failed('/cart', created.status);
    return created.token;
  };
  let current = await put(getCookie(CART_COOKIE) ?? (await fresh()));
  if (current.response.status === 404) {
    // The cart expired or was completed: start a new one.
    current = await put(await fresh());
  }
  const { data: cart, response } = current;
  if (cart) return { ok: true, cart: await view(cart, locale) };
  const error = cartWriteError('item', response.status);
  if (error) return { ok: false, error };
  throw failed('/cart/items/{variantId}', response.status);
}

export const setCartItem = createServerFn({ method: 'POST' })
  .validator(
    variantInput.extend({ qty: z.number().int().min(1).max(MAX_LINE_QTY) }),
  )
  .handler(async ({ data }): Promise<CartWriteResult> => {
    privateResponse();
    return putItem(data.locale, data.variantId, data.qty);
  });

/** Adds `qty` pieces to the line: current quantity + `qty`, capped at 99. */
export const addToCart = createServerFn({ method: 'POST' })
  .validator(
    variantInput.extend({ qty: z.number().int().min(1).max(MAX_LINE_QTY) }),
  )
  .handler(async ({ data }): Promise<CartWriteResult> => {
    privateResponse();
    let current = 0;
    const token = getCookie(CART_COOKIE);
    if (token) {
      const { data: cart } = await api().GET('/cart', {
        params: { header: { [TOKEN_HEADER]: token } },
      });
      current =
        cart?.items.find((i) => i.variantId === data.variantId)?.qty ?? 0;
    }
    return putItem(data.locale, data.variantId, cappedQty(current, data.qty));
  });

export const removeCartItem = createServerFn({ method: 'POST' })
  .validator(variantInput)
  .handler(async ({ data }): Promise<CartView | null> => {
    privateResponse();
    const token = getCookie(CART_COOKIE);
    if (!token) return null;
    const { data: cart, response } = await api().DELETE(
      '/cart/items/{variantId}',
      {
        params: {
          path: { variantId: data.variantId },
          header: { [TOKEN_HEADER]: token },
        },
      },
    );
    if (response.status === 404) {
      dropToken();
      return null;
    }
    if (!cart) throw failed('/cart/items/{variantId}', response.status);
    return view(cart, data.locale);
  });

/** Applies a promo code; a refusal is a typed result with the reason, nothing is thrown. */
export const applyCoupon = createServerFn({ method: 'POST' })
  .validator(localeInput.extend({ code: z.string().trim().min(1).max(64) }))
  .handler(async ({ data }): Promise<CouponWriteResult> => {
    privateResponse();
    const token = getCookie(CART_COOKIE);
    if (!token) return { ok: false, reason: 'no_cart' };
    const {
      data: cart,
      response,
      error,
    } = await api().PUT('/cart/coupon', {
      params: { header: { [TOKEN_HEADER]: token } },
      body: { code: data.code },
    });
    if (cart) return { ok: true, cart: await view(cart, data.locale) };
    const reason = couponRefusal(response.status, error);
    if (!reason) throw failed('/cart/coupon', response.status);
    if (reason === 'no_cart') dropToken();
    return { ok: false, reason };
  });

/** Removes the promo code of the cart (also fine when there is none). */
export const removeCoupon = createServerFn({ method: 'POST' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<CartView | null> => {
    privateResponse();
    const token = getCookie(CART_COOKIE);
    if (!token) return null;
    const { data: cart, response } = await api().DELETE('/cart/coupon', {
      params: { header: { [TOKEN_HEADER]: token } },
    });
    if (response.status === 404) {
      dropToken();
      return null;
    }
    if (!cart) throw failed('/cart/coupon', response.status);
    return view(cart, data.locale);
  });

/** Chooses the store of the cart, creating the cart when needed. */
export const setCartLocation = createServerFn({ method: 'POST' })
  .validator(localeInput.extend({ locationId: z.uuid() }))
  .handler(async ({ data }): Promise<CartWriteResult> => {
    privateResponse();
    const token = getCookie(CART_COOKIE);
    if (token) {
      const { data: cart, response } = await api().PUT('/cart/location', {
        params: { header: { [TOKEN_HEADER]: token } },
        body: { locationId: data.locationId },
      });
      if (cart) return { ok: true, cart: await view(cart, data.locale) };
      // 404 means either a gone cart or a store that is not active.
      if (response.status !== 404 && response.status !== 400) {
        throw failed('/cart/location', response.status);
      }
      const { response: probe } = await api().GET('/cart', {
        params: { header: { [TOKEN_HEADER]: token } },
      });
      if (probe.status !== 404)
        return { ok: false, error: 'location_unavailable' };
      dropToken();
    }
    const created = await createCart(data.locationId);
    if ('cart' in created) {
      return { ok: true, cart: await view(created.cart, data.locale) };
    }
    const error = cartWriteError('location', created.status);
    if (error) return { ok: false, error };
    throw failed('/cart', created.status);
  });

/** Active stores with name and address in the page locale. */
export const getStoreLocations = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<StoreLocation[]> => {
    privateResponse();
    const { data: body, response } = await api().GET('/storefront/locations', {
      params: { query: { locale: data.locale } },
    });
    if (!body) throw failed('/storefront/locations', response.status);
    return body.items;
  });
