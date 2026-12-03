import { describe, expect, it } from 'vitest';
import {
  type CheckoutForm,
  PHONE_PATTERN,
  checkoutErrorCode,
  groupSlots,
  pickupByText,
  slotText,
  validateCheckout,
} from './checkout-logic';

describe('checkoutErrorCode', () => {
  it.each([
    [
      409,
      'Cart is not ready for checkout: location_required',
      'cart_not_ready',
    ],
    [404, 'Cart not found', 'cart_not_ready'],
    [409, 'Insufficient stock', 'cart_not_ready'],
    [409, 'This store does not deliver', 'no_delivery'],
    [409, 'Courier delivery needs the delivery point', 'address_required'],
    [
      409,
      "The address is outside the store's delivery zones (12000 m away)",
      'out_of_zone',
    ],
    [
      409,
      'Delivery to this address needs a goods total of at least 12500 (minor units)',
      'below_minimum',
    ],
    [409, 'Choose a delivery slot', 'slot_required'],
    [409, 'This store has no delivery slots', 'no_slots'],
    [409, 'No such delivery slot', 'slot_unavailable'],
    [409, 'This delivery slot is too soon to book', 'slot_unavailable'],
    [409, 'This delivery slot is full', 'slot_unavailable'],
    [400, 'isAnonymous needs a recipient', 'anonymous_needs_recipient'],
    [400, 'something else', 'invalid'],
    [409, 'something else', 'unknown'],
  ])('%i %s -> %s', (status, message, code) => {
    expect(checkoutErrorCode(status, message)).toBe(code);
  });
});

describe('PHONE_PATTERN', () => {
  it('mirrors the API rule', () => {
    expect(PHONE_PATTERN.test('+380 44 123 45 67')).toBe(true);
    expect(PHONE_PATTERN.test('(044) 123-45-67')).toBe(true);
    expect(PHONE_PATTERN.test('1234')).toBe(false);
    expect(PHONE_PATTERN.test('12345abc')).toBe(false);
    expect(PHONE_PATTERN.test('++380441234567')).toBe(false);
  });
});

describe('validateCheckout', () => {
  const ok: CheckoutForm = {
    name: 'Anna',
    phone: '+380 44 123 45 67',
    email: '',
    method: 'pickup',
    address: '',
    point: null,
    slotStart: null,
    slotsRequired: false,
    hasRecipient: false,
    recipientName: '',
    recipientPhone: '',
    isAnonymous: false,
    cardMessage: '',
  };

  it('accepts a valid pickup', () => {
    expect(validateCheckout(ok)).toEqual({});
  });

  it('checks contact fields', () => {
    expect(
      validateCheckout({ ...ok, name: ' ', phone: 'abc', email: 'nope' }),
    ).toEqual({ name: 'required', phone: 'invalid', email: 'invalid' });
    expect(validateCheckout({ ...ok, name: 'x'.repeat(201) })).toEqual({
      name: 'too_long',
    });
    expect(validateCheckout({ ...ok, email: 'a@b.co' })).toEqual({});
  });

  it('needs address, point and, when slots exist, a slot for a courier', () => {
    const courier = { ...ok, method: 'courier' as const };
    expect(validateCheckout({ ...courier, slotsRequired: true })).toEqual({
      address: 'required',
      point: 'required',
      slot: 'required',
    });
    expect(
      validateCheckout({
        ...courier,
        address: 'Main st 1',
        point: { latitude: 50, longitude: 30 },
      }),
    ).toEqual({});
  });

  it('checks the recipient only when there is one', () => {
    expect(validateCheckout({ ...ok, hasRecipient: true })).toEqual({
      recipientName: 'required',
      recipientPhone: 'required',
    });
    expect(validateCheckout({ ...ok, recipientName: '' })).toEqual({});
  });

  it('limits the card message to 500 characters', () => {
    expect(validateCheckout({ ...ok, cardMessage: 'x'.repeat(500) })).toEqual(
      {},
    );
    expect(validateCheckout({ ...ok, cardMessage: 'x'.repeat(501) })).toEqual({
      cardMessage: 'too_long',
    });
  });
});

describe('groupSlots', () => {
  const slot = (startsAt: string, endsAt: string, available = true) => ({
    startsAt,
    endsAt,
    available,
  });

  it('groups by date and labels in the time zone', () => {
    const groups = groupSlots(
      [
        slot('2026-05-04T07:00:00Z', '2026-05-04T09:00:00Z'),
        slot('2026-05-04T09:00:00Z', '2026-05-04T11:00:00Z', false),
        slot('2026-05-05T07:00:00Z', '2026-05-05T09:00:00Z'),
      ],
      'Europe/Kyiv',
      'en-GB',
    );
    expect(groups.map((g) => g.dateKey)).toEqual(['2026-05-04', '2026-05-05']);
    expect(groups[0].slots).toEqual([
      {
        startsAt: '2026-05-04T07:00:00Z',
        available: true,
        label: '10:00–12:00',
      },
      {
        startsAt: '2026-05-04T09:00:00Z',
        available: false,
        label: '12:00–14:00',
      },
    ]);
    expect(groups[0].dateText).toContain('Monday');
  });

  it('puts a late evening slot on the local date, not the UTC one', () => {
    const [group] = groupSlots(
      [slot('2026-05-04T21:30:00Z', '2026-05-04T22:30:00Z')],
      'Europe/Kyiv',
      'en-GB',
    );
    expect(group.dateKey).toBe('2026-05-05');
    expect(group.slots[0].label).toBe('00:30–01:30');
  });

  it('follows the offset change when clocks go back (2026-10-25)', () => {
    const groups = groupSlots(
      [
        // 00:30 on the 25th is still summer time (UTC+3).
        slot('2026-10-24T21:30:00Z', '2026-10-24T22:30:00Z'),
        // 23:30 on the 25th is winter time (UTC+2).
        slot('2026-10-25T21:30:00Z', '2026-10-25T22:30:00Z'),
        // 00:00 on the 26th.
        slot('2026-10-25T22:00:00Z', '2026-10-25T23:00:00Z'),
      ],
      'Europe/Kyiv',
      'en-GB',
    );
    expect(groups.map((g) => g.dateKey)).toEqual(['2026-10-25', '2026-10-26']);
    expect(groups[0].slots.map((s) => s.label)).toEqual([
      '00:30–01:30',
      '23:30–00:30',
    ]);
  });
});

describe('slotText', () => {
  it('has the date and the range', () => {
    const text = slotText(
      '2026-05-04T07:00:00Z',
      '2026-05-04T09:00:00Z',
      'Europe/Kyiv',
      'en-GB',
    );
    expect(text).toContain('4 May');
    expect(text.endsWith(', 10:00–12:00')).toBe(true);
  });
});

describe('pickupByText', () => {
  it('has the date and the time in the network time zone', () => {
    const text = pickupByText('2026-05-04T15:00:00Z', 'Europe/Kyiv', 'en-GB');
    expect(text).toContain('4 May');
    expect(text.endsWith('18:00')).toBe(true);
  });
});
