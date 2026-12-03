import { describe, expect, it } from 'vitest';
import { CART_COOKIE, cartCookieOptions } from './cart-cookie';

describe('cartCookieOptions', () => {
  it('is httpOnly, lax, site-wide and lives 30 days', () => {
    expect(cartCookieOptions('http://localhost:3000')).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: 2_592_000,
    });
    expect(CART_COOKIE).toBe('flower_cart');
  });

  it('is Secure for an https origin only', () => {
    expect(cartCookieOptions('https://flowers.example').secure).toBe(true);
    expect(cartCookieOptions('http://flowers.example').secure).toBe(false);
  });
});
