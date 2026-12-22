// Pure helpers of the customer account pages (IAM-03).

export type AuthErrorCode =
  | 'too_many_requests'
  | 'captcha'
  | 'link_invalid'
  | 'invalid'
  | 'unavailable'
  | 'unknown';

/** Localized code for an answer of a link request or of `/verify`. */
export function authErrorCode(status: number): AuthErrorCode {
  if (status === 429) return 'too_many_requests';
  if (status === 409) return 'unavailable';
  if (status === 403) return 'captcha';
  if (status === 401) return 'link_invalid';
  if (status === 400) return 'invalid';
  return 'unknown';
}

/**
 * The `redirect` search param of the sign-in page, only when it is a
 * same-site relative path: one leading `/`, no `//`, no backslash, no scheme,
 * no control characters. Anything else is null (the page goes to the account).
 */
export function safeRedirectPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (value.includes('\\')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}
