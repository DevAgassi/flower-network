/** Name of the httpOnly cookie that holds the customer session token (IAM-03). */
export const CUSTOMER_COOKIE = 'flower_customer';

/** Header of the API that carries the customer session token. */
export const CUSTOMER_TOKEN_HEADER = 'X-Customer-Token';

/** The API session lives 30 days. */
const THIRTY_DAYS_SECONDS = 60 * 60 * 24 * 30;

export interface CustomerCookieOptions {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: '/';
  maxAge: number;
}

/**
 * Options of the customer cookie: invisible to scripts, `Secure` when the
 * public origin is https, shared by every page of the site.
 */
export function customerCookieOptions(siteUrl: string): CustomerCookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: siteUrl.startsWith('https'),
    path: '/',
    maxAge: THIRTY_DAYS_SECONDS,
  };
}
