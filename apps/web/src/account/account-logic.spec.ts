import { describe, expect, it } from 'vitest';
import { authErrorCode, safeRedirectPath } from './account-logic';
import { CUSTOMER_COOKIE, customerCookieOptions } from './customer-cookie';

describe('safeRedirectPath', () => {
  it('accepts same-site relative paths', () => {
    expect(safeRedirectPath('/uk/checkout')).toBe('/uk/checkout');
    expect(safeRedirectPath('/uk/account?x=1#a')).toBe('/uk/account?x=1#a');
  });

  it.each([
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    'https://evil.example',
    'javascript:alert(1)',
    'evil',
    '',
    '/uk\n/x',
  ])('rejects %j', (value) => {
    expect(safeRedirectPath(value)).toBeNull();
  });

  it('rejects non-strings', () => {
    expect(safeRedirectPath(undefined)).toBeNull();
    expect(safeRedirectPath(['/a'])).toBeNull();
  });
});

describe('authErrorCode', () => {
  it('maps statuses to localized codes', () => {
    expect(authErrorCode(429)).toBe('too_many_requests');
    expect(authErrorCode(409)).toBe('unavailable');
    expect(authErrorCode(403)).toBe('captcha');
    expect(authErrorCode(401)).toBe('link_invalid');
    expect(authErrorCode(400)).toBe('invalid');
    expect(authErrorCode(500)).toBe('unknown');
  });

  it('tells a session that is too old from a failed captcha', () => {
    expect(authErrorCode(403, 'recent_sign_in_required')).toBe('sign_in_again');
    expect(authErrorCode(403, 'other')).toBe('captcha');
  });
});

describe('customerCookieOptions', () => {
  it('is httpOnly, lax, site-wide and lives 30 days', () => {
    expect(customerCookieOptions('http://localhost:3000')).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: 2_592_000,
    });
    expect(CUSTOMER_COOKIE).toBe('flower_customer');
  });

  it('is Secure for an https origin only', () => {
    expect(customerCookieOptions('https://flowers.example').secure).toBe(true);
    expect(customerCookieOptions('http://flowers.example').secure).toBe(false);
  });
});
