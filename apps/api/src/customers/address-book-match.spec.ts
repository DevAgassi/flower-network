import { sameAddress, sameRecipient } from './address-book-match.js';

describe('sameAddress', () => {
  const home = { address: 'Хрещатик, 1', latitude: 50.45, longitude: 30.52 };

  it('ignores case and extra spaces of the text', () => {
    expect(sameAddress(home, { ...home, address: ' хрещатик,  1 ' })).toBe(
      true,
    );
  });

  it('ignores the Unicode composition of the text', () => {
    const composed = { ...home, address: 'Київ' };
    expect(
      sameAddress(composed, {
        ...home,
        address: composed.address.normalize('NFD'),
      }),
    ).toBe(true);
  });

  it('tells another text or another point apart', () => {
    expect(sameAddress(home, { ...home, address: 'Хрещатик, 2' })).toBe(false);
    expect(sameAddress(home, { ...home, latitude: 50.451 })).toBe(false);
    expect(sameAddress(home, { ...home, longitude: 30.521 })).toBe(false);
  });
});

describe('sameRecipient', () => {
  const olena = { name: 'Olena K', phone: '+380 50 123 45 67' };

  it('ignores how the phone and the name are written', () => {
    expect(
      sameRecipient(olena, { name: 'olena  k', phone: '+380(50)123-45-67' }),
    ).toBe(true);
  });

  it('tells another name or number apart', () => {
    expect(sameRecipient(olena, { ...olena, name: 'Olena M' })).toBe(false);
    expect(sameRecipient(olena, { ...olena, phone: '+380 50 123 45 68' })).toBe(
      false,
    );
  });
});
