/** Name of the httpOnly cookie that holds the cart token (STF-03). */
export const CART_COOKIE = 'flower_cart';

/** The API keeps a cart 30 days after its last write. */
const THIRTY_DAYS_SECONDS = 60 * 60 * 24 * 30;

export interface CartCookieOptions {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: '/';
  maxAge: number;
}

/**
 * Options of the cart cookie: invisible to scripts, `Secure` when the public
 * origin is https, shared by every page of the site.
 */
export function cartCookieOptions(siteUrl: string): CartCookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: siteUrl.startsWith('https'),
    path: '/',
    maxAge: THIRTY_DAYS_SECONDS,
  };
}
