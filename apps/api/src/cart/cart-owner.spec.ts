import { describe, expect, it } from 'vitest';
import { cartOwnerOf } from './cart-owner.js';

const TOKEN = 'A'.repeat(43);
const customer = {
  id: 'customer-1',
  email: 'a@example.com',
  verifiedPhone: null,
};

describe('cartOwnerOf', () => {
  it('is the guest cart of the token', () => {
    expect(cartOwnerOf({ headers: { 'x-cart-token': TOKEN } })).toEqual({
      token: TOKEN,
    });
  });

  it('is the cart of the signed-in customer without a cart token', () => {
    expect(
      cartOwnerOf({ headers: { 'x-customer-token': TOKEN }, customer }),
    ).toEqual({ customerId: 'customer-1' });
  });

  it('lets the cart token decide when both are sent', () => {
    const headers = { 'x-cart-token': TOKEN, 'x-customer-token': TOKEN };

    expect(cartOwnerOf({ headers, customer })).toEqual({ token: TOKEN });
    // An ended session does not matter for a guest cart.
    expect(cartOwnerOf({ headers })).toEqual({ token: TOKEN });
  });

  it.each(['', 'short', `${TOKEN}A`])(
    'answers 400 for the malformed cart token "%s", also when signed in',
    (value) => {
      expect(() =>
        cartOwnerOf({ headers: { 'x-cart-token': value }, customer }),
      ).toThrow(expect.objectContaining({ status: 400 }));
    },
  );

  it('answers 401 for an ended session, never a guest', () => {
    expect(() =>
      cartOwnerOf({ headers: { 'x-customer-token': TOKEN } }),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('answers 400 without any header', () => {
    expect(() => cartOwnerOf({ headers: {} })).toThrow(
      expect.objectContaining({ status: 400 }),
    );
  });
});
