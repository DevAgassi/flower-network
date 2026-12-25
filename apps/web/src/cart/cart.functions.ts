import type { ApiSchemas } from '@flower/api-client';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import type { VariantCard } from '#/catalog/catalog.functions';
import { variantCards } from '#/catalog/variant-cards.server';
import type { CartStock } from './store-fit';
import { moneyFormatter } from '#/i18n/money.server';
import {
  type CartAccess,
  cartAccess,
  cartGone,
  cartHeaders,
  openCart,
} from './cart-access.server';
import {
  type CartLineView,
  type CartView,
  type CartWriteResult,
  type CouponWriteResult,
  MAX_LINE_QTY,
  cappedQty,
  cartWriteError,
  couponRefusal,
  toCartView,
} from './cart-logic';

// Server functions over the cart API (STF-03). A guest's cart token and a
// customer's session token live in httpOnly cookies; `cart-access.server.ts`
// decides which of them reaches the cart (IAM-07). Neither is ever returned to
// the client. Every response is private: the cart is per visitor.

export type {
  CartErrorCode,
  CartLineView,
  CartView,
  CartWriteResult,
  CouponRefusal,
  CouponWriteResult,
} from './cart-logic';
export type StoreLocation = ApiSchemas['StorefrontLocation'];
export type CartCardLine = CartLineView & { card: VariantCard | null };
export type CartWithCards = Omit<CartView, 'items'> & { items: CartCardLine[] };

const api = () => visitorApi();

const localeInput = z.object({ locale: z.string().max(35) });
const variantInput = localeInput.extend({ variantId: z.uuid() });

function privateResponse(): void {
  setResponseHeader('Cache-Control', 'private, no-store');
}

async function view(
  cart: ApiSchemas['Cart'],
  locale: string,
): Promise<CartView> {
  return toCartView(cart, await moneyFormatter(locale));
}

/** The visitor's cart; null when there is none, or the API forgot it. */
async function readCart(locale: string): Promise<CartView | null> {
  privateResponse();
  const access = await cartAccess();
  if (!access) return null;
  const { data: cart, response } = await api().GET('/cart', {
    params: { header: cartHeaders(access) },
  });
  if (cart) return view(cart, locale);
  if (cartGone(access, response.status)) return null;
  throw apiFailure('/cart', response.status);
}

export const getCart = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(({ data }) => readCart(data.locale));

/** The cart for a page that shows its lines: with their options and photos. */
export const getCartWithCards = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<CartWithCards | null> => {
    const cart = await readCart(data.locale);
    if (!cart) return null;
    const cards = await variantCards(
      cart.items.map((item) => item.variantId),
      data.locale,
    );
    return {
      ...cart,
      items: cart.items.map((item) => ({
        ...item,
        card: cards.get(item.variantId) ?? null,
      })),
    };
  });

/**
 * What every store can sell of the variants (at most 50, like the lines of a
 * cart); null when that cannot be read, because the cart works without it.
 */
export const getCartStock = createServerFn({ method: 'GET' })
  .validator(z.object({ variantIds: z.array(z.uuid()).min(1).max(50) }))
  .handler(async ({ data }): Promise<CartStock | null> => {
    privateResponse();
    const answer = await api()
      .GET('/availability', {
        params: { query: { variantIds: data.variantIds.join(',') } },
      })
      .catch(() => null);
    if (!answer?.data) return null;
    const stock: CartStock = {};
    for (const { variantId, locations } of answer.data.items) {
      for (const { locationId, availableQty } of locations) {
        (stock[locationId] ??= {})[variantId] = availableQty;
      }
    }
    return stock;
  });

/**
 * Sets the quantity of a line (1–99), opening a cart when the visitor has
 * none or the old one is gone.
 */
async function putItem(
  access: CartAccess | null,
  locale: string,
  variantId: string,
  qty: number,
): Promise<CartWriteResult> {
  const put = (to: CartAccess) =>
    api().PUT('/cart/items/{variantId}', {
      params: { path: { variantId }, header: cartHeaders(to) },
      body: { qty },
    });
  const fresh = async (): Promise<CartAccess> => {
    const opened = await openCart(access);
    if (!opened.cart) throw apiFailure('/cart', opened.status);
    return opened.access;
  };
  let current = await put(access ?? (await fresh()));
  if (
    current.response.status === 404 ||
    // The session ended: `openCart` drops its cookie and opens a guest cart.
    current.response.status === 401
  ) {
    // The cart expired or was completed: start a new one.
    current = await put(await fresh());
  }
  const { data: cart, response } = current;
  if (cart) return { ok: true, cart: await view(cart, locale) };
  const error = cartWriteError('item', response.status);
  if (error) return { ok: false, error };
  throw apiFailure('/cart/items/{variantId}', response.status);
}

export const setCartItem = createServerFn({ method: 'POST' })
  .validator(
    variantInput.extend({ qty: z.number().int().min(1).max(MAX_LINE_QTY) }),
  )
  .handler(async ({ data }): Promise<CartWriteResult> => {
    privateResponse();
    return putItem(await cartAccess(), data.locale, data.variantId, data.qty);
  });

/** Adds `qty` pieces to the line: current quantity + `qty`, capped at 99. */
export const addToCart = createServerFn({ method: 'POST' })
  .validator(
    variantInput.extend({ qty: z.number().int().min(1).max(MAX_LINE_QTY) }),
  )
  .handler(async ({ data }): Promise<CartWriteResult> => {
    privateResponse();
    let current = 0;
    const access = await cartAccess();
    if (access) {
      const { data: cart } = await api().GET('/cart', {
        params: { header: cartHeaders(access) },
      });
      current =
        cart?.items.find((i) => i.variantId === data.variantId)?.qty ?? 0;
    }
    return putItem(
      access,
      data.locale,
      data.variantId,
      cappedQty(current, data.qty),
    );
  });

export const removeCartItem = createServerFn({ method: 'POST' })
  .validator(variantInput)
  .handler(async ({ data }): Promise<CartView | null> => {
    privateResponse();
    const access = await cartAccess();
    if (!access) return null;
    const { data: cart, response } = await api().DELETE(
      '/cart/items/{variantId}',
      {
        params: {
          path: { variantId: data.variantId },
          header: cartHeaders(access),
        },
      },
    );
    if (cart) return view(cart, data.locale);
    if (cartGone(access, response.status)) return null;
    throw apiFailure('/cart/items/{variantId}', response.status);
  });

/** Applies a promo code; a refusal is a typed result with the reason, nothing is thrown. */
export const applyCoupon = createServerFn({ method: 'POST' })
  .validator(localeInput.extend({ code: z.string().trim().min(1).max(64) }))
  .handler(async ({ data }): Promise<CouponWriteResult> => {
    privateResponse();
    const access = await cartAccess();
    if (!access) return { ok: false, reason: 'no_cart' };
    const {
      data: cart,
      response,
      error,
    } = await api().PUT('/cart/coupon', {
      params: { header: cartHeaders(access) },
      body: { code: data.code },
    });
    if (cart) return { ok: true, cart: await view(cart, data.locale) };
    // A 400 here is the code, not the cart.
    if (response.status !== 400 && cartGone(access, response.status)) {
      return { ok: false, reason: 'no_cart' };
    }
    const reason = couponRefusal(response.status, error);
    if (!reason) throw apiFailure('/cart/coupon', response.status);
    return { ok: false, reason };
  });

/** Removes the promo code of the cart (also fine when there is none). */
export const removeCoupon = createServerFn({ method: 'POST' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<CartView | null> => {
    privateResponse();
    const access = await cartAccess();
    if (!access) return null;
    const { data: cart, response } = await api().DELETE('/cart/coupon', {
      params: { header: cartHeaders(access) },
    });
    if (cart) return view(cart, data.locale);
    if (cartGone(access, response.status)) return null;
    throw apiFailure('/cart/coupon', response.status);
  });

/** Chooses the store of the cart, opening a cart when needed. */
export const setCartLocation = createServerFn({ method: 'POST' })
  .validator(localeInput.extend({ locationId: z.uuid() }))
  .handler(async ({ data }): Promise<CartWriteResult> => {
    privateResponse();
    const access = await cartAccess();
    if (access) {
      const { data: cart, response } = await api().PUT('/cart/location', {
        params: { header: cartHeaders(access) },
        body: { locationId: data.locationId },
      });
      if (cart) return { ok: true, cart: await view(cart, data.locale) };
      // 404 means either a gone cart or a store that is not active; a 401 is
      // an ended session, which `openCart` below turns into a guest cart.
      if (response.status === 404 || response.status === 400) {
        const { response: probe } = await api().GET('/cart', {
          params: { header: cartHeaders(access) },
        });
        if (probe.ok) return { ok: false, error: 'location_unavailable' };
      } else if (response.status !== 401) {
        throw apiFailure('/cart/location', response.status);
      }
    }
    const opened = await openCart(access, data.locationId);
    if (opened.cart) {
      return { ok: true, cart: await view(opened.cart, data.locale) };
    }
    const error = cartWriteError('location', opened.status);
    if (error) return { ok: false, error };
    throw apiFailure('/cart', opened.status);
  });

/** Active stores with name and address in the page locale. */
export const getStoreLocations = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<StoreLocation[]> => {
    privateResponse();
    const { data: body, response } = await api().GET('/storefront/locations', {
      params: { query: { locale: data.locale } },
    });
    if (!body) throw apiFailure('/storefront/locations', response.status);
    return body.items;
  });
