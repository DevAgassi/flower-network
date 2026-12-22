import type { ApiSchemas } from '@flower/api-client';
import {
  deleteCookie,
  getCookie,
  setCookie,
} from '@tanstack/react-start/server';
import { CUSTOMER_TOKEN_HEADER } from '#/account/customer-cookie';
import {
  dropCustomerToken,
  readCustomerToken,
} from '#/account/customer-session.server';
import { getServerEnv } from '#/env.server';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { CART_COOKIE, cartCookieOptions } from './cart-cookie';

// Server only: decides which cart a visitor has (IAM-07). Shared by the cart
// and checkout server functions. Never re-export from a `*.functions.ts` file.

/** The token that reaches the visitor's cart, and whose cart it is. */
export interface CartAccess {
  kind: 'guest' | 'customer';
  token: string;
}

const CART_TOKEN_HEADER = 'X-Cart-Token';

/** The one header the API finds the cart by. */
export function cartHeaders(access: CartAccess): {
  'X-Cart-Token'?: string;
  'X-Customer-Token'?: string;
} {
  return access.kind === 'guest'
    ? { [CART_TOKEN_HEADER]: access.token }
    : { [CUSTOMER_TOKEN_HEADER]: access.token };
}

export function dropCartToken(): void {
  deleteCookie(CART_COOKIE, { path: '/' });
}

/**
 * The cart of the current visitor: of the account when signed in, else the
 * guest cart of the cookie, else null. A signed-in visitor who still has a
 * guest cart gets it moved into the account first. That happens here and not
 * at sign-in, so a merge that failed is done by the next request: the cookie
 * goes away only after the API answered.
 */
export async function cartAccess(): Promise<CartAccess | null> {
  const guestToken = getCookie(CART_COOKIE);
  const customerToken = readCustomerToken();
  const guest: CartAccess | null = guestToken
    ? { kind: 'guest', token: guestToken }
    : null;
  if (!customerToken) return guest;
  const customer: CartAccess = { kind: 'customer', token: customerToken };
  if (!guest) return customer;

  const { response } = await visitorApi().POST('/cart/merge', {
    params: {
      header: {
        [CART_TOKEN_HEADER]: guest.token,
        [CUSTOMER_TOKEN_HEADER]: customer.token,
      },
    },
  });
  // 400: the cookie is not a cart token, so there is no guest cart to keep.
  if (response.ok || response.status === 400) {
    dropCartToken();
    return customer;
  }
  if (response.status === 401) {
    // The session has ended: the visitor is a guest again, with their cart.
    dropCustomerToken();
    return guest;
  }
  throw apiFailure('/cart/merge', response.status);
}

/** True when the API ended the session behind the access; its cookie is then dropped. */
export function sessionEnded(access: CartAccess, status: number): boolean {
  if (access.kind !== 'customer' || status !== 401) return false;
  dropCustomerToken();
  return true;
}

/**
 * True when there is no cart behind the access any more. A cookie that is of
 * no use is dropped: the token of a gone guest cart, or an ended session. A
 * customer whose cart was ordered (`404`) stays signed in.
 */
export function cartGone(access: CartAccess, status: number): boolean {
  if (access.kind === 'customer') {
    return status === 404 || sessionEnded(access, status);
  }
  if (status !== 404 && status !== 400) return false;
  dropCartToken();
  return true;
}

export type OpenedCart =
  | { cart: ApiSchemas['Cart']; access: CartAccess }
  /** The API refused: the status of its answer. */
  | { cart: null; status: number };

/**
 * Opens a cart to write to: the one of the account (created when there is
 * none), or a new guest cart whose token goes to the cookie. A session that
 * has ended meanwhile gives a guest cart.
 */
export async function openCart(
  access: CartAccess | null,
  locationId?: string,
): Promise<OpenedCart> {
  const customer = access?.kind === 'customer' ? access : null;
  const { data, response } = await visitorApi().POST('/cart', {
    params: { header: customer ? cartHeaders(customer) : {} },
    body: locationId ? { locationId } : {},
  });
  if (!data) {
    if (customer && sessionEnded(customer, response.status)) {
      return openCart(null, locationId);
    }
    return { cart: null, status: response.status };
  }
  if (customer) return { cart: data.cart, access: customer };
  if (!data.token) throw new Error('API /cart returned no token');
  setCookie(
    CART_COOKIE,
    data.token,
    cartCookieOptions(getServerEnv().SITE_URL),
  );
  return { cart: data.cart, access: { kind: 'guest', token: data.token } };
}
