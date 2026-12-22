import { describe, expect, it } from 'vitest';
import {
  addressText,
  bookErrorCode,
  findSavedAddress,
  findSavedRecipient,
  withEntry,
} from './address-book-logic';

const home = {
  id: 'a',
  label: 'Home',
  address: 'Khreshchatyk 1',
  latitude: 50.45,
  longitude: 30.52,
};
const point = { latitude: 50.45, longitude: 30.52 };

describe('bookErrorCode', () => {
  it('maps the refusals and leaves the rest to the caller', () => {
    expect([401, 400, 409, 404].map(bookErrorCode)).toEqual([
      'signed_out',
      'invalid',
      'full',
      'gone',
    ]);
    expect(bookErrorCode(429)).toBeNull();
    expect(bookErrorCode(500)).toBeNull();
  });
});

describe('addressText', () => {
  it('puts the label first when there is one', () => {
    expect(addressText(home)).toBe('Home: Khreshchatyk 1');
    expect(addressText({ ...home, label: null })).toBe('Khreshchatyk 1');
  });
});

describe('findSavedAddress', () => {
  it('finds the address the form holds', () => {
    expect(findSavedAddress([home], ' Khreshchatyk 1 ', point)).toBe(home);
  });

  it('finds nothing once the text or the pin changed, or without a pin', () => {
    expect(findSavedAddress([home], 'Khreshchatyk 2', point)).toBeUndefined();
    expect(
      findSavedAddress([home], home.address, { ...point, latitude: 50.46 }),
    ).toBeUndefined();
    expect(findSavedAddress([home], home.address, null)).toBeUndefined();
  });
});

describe('findSavedRecipient', () => {
  const mum = { id: 'r', name: 'Olena', phone: '+380 50 123 45 67' };

  it('finds the recipient the form holds, and nothing after an edit', () => {
    expect(findSavedRecipient([mum], ' Olena', mum.phone)).toBe(mum);
    expect(findSavedRecipient([mum], 'Olena K', mum.phone)).toBeUndefined();
    expect(findSavedRecipient([mum], 'Olena', '+380')).toBeUndefined();
  });
});

describe('withEntry', () => {
  it('replaces an entry in place and puts a new one first', () => {
    const work = { ...home, id: 'b' };
    const renamed = { ...home, label: 'Mum' };
    expect(withEntry([work, home], renamed)).toEqual([work, renamed]);
    expect(withEntry([home], work)).toEqual([work, home]);
  });
});
