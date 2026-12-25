import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type CheckoutForm,
  PHONE_PATTERN,
  checkoutErrorCode,
  defaultPaymentMethod,
  deliveryTotals,
  paymentOptions,
  paymentReturnPath,
  safeRedirectUrl,
  deadlineText,
  groupSlots,
  momentText,
  pastDayText,
  slotText,
  timelineTexts,
  validateCheckout,
} from './checkout-logic';

const NOW = new Date('2026-05-03T09:00:00Z');

describe('payment methods', () => {
  it('offers in_store only for a pickup', () => {
    expect(paymentOptions('pickup', ['online', 'in_store'])).toEqual([
      'online',
      'in_store',
    ]);
    expect(paymentOptions('courier', ['online', 'in_store'])).toEqual([
      'online',
    ]);
  });

  it('offers nothing for a courier order when online is not available', () => {
    expect(paymentOptions('courier', ['in_store'])).toEqual([]);
    expect(paymentOptions('pickup', ['in_store'])).toEqual(['in_store']);
  });

  it('defaults to online when offered, else in_store, else none', () => {
    expect(defaultPaymentMethod(['online', 'in_store'])).toBe('online');
    expect(defaultPaymentMethod(['in_store'])).toBe('in_store');
    expect(defaultPaymentMethod([])).toBeNull();
  });

  afterEach(() => vi.unstubAllEnvs());

  it('accepts only https redirect URLs in production builds', () => {
    vi.stubEnv('PROD', true);
    expect(safeRedirectUrl('https://pay.example/session/1')).toBe(
      'https://pay.example/session/1',
    );
    expect(safeRedirectUrl('http://pay.example/session/1')).toBeNull();
    expect(safeRedirectUrl('javascript:alert(1)')).toBeNull();
  });

  it('accepts http(s) redirect URLs in development', () => {
    vi.stubEnv('PROD', false);
    expect(safeRedirectUrl('http://localhost:3001/pay')).toBe(
      'http://localhost:3001/pay',
    );
  });

  it('accepts only http(s) redirect URLs', () => {
    expect(safeRedirectUrl('https://pay.example/session/1')).toBe(
      'https://pay.example/session/1',
    );
    expect(safeRedirectUrl('javascript:alert(1)')).toBeNull();
    expect(safeRedirectUrl('not a url')).toBeNull();
    expect(safeRedirectUrl(null)).toBeNull();
  });

  it('sends a returned customer to the order page and never to another host', () => {
    expect(paymentReturnPath({ locale: 'uk', token: 'a_b-1' })).toBe(
      '/uk/orders/a_b-1?payment=return',
    );
    expect(paymentReturnPath({ locale: '/evil.example', token: 'x?y#z' })).toBe(
      '/%2Fevil.example/orders/x%3Fy%23z?payment=return',
    );
  });

  it('maps the online-payment-off refusal', () => {
    expect(checkoutErrorCode(409, 'Online payment is not available')).toBe(
      'online_unavailable',
    );
  });
});

describe('checkoutErrorCode', () => {
  it('knows a changed cart by the code of the answer, whatever the message', () => {
    expect(checkoutErrorCode(409, 'Any text', 'CART_CHANGED')).toBe(
      'cart_changed',
    );
    expect(checkoutErrorCode(409, 'Any text', 'OTHER')).toBe('unknown');
  });

  it.each([
    [
      409,
      'Cart is not ready for checkout: location_required',
      'cart_not_ready',
    ],
    [404, 'Cart not found', 'cart_changed'],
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
    paymentOptions: ['online', 'in_store'],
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

  it('refuses a form with no payment method on offer', () => {
    expect(
      validateCheckout({ ...ok, method: 'courier', paymentOptions: [] })
        .payment,
    ).toBe('required');
  });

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
      new Date('2026-05-04T06:00:00Z'),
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
    expect(groups[0].dateText).toBe('Today');
    expect(groups[1].dateText).toContain('5 May');
  });

  it('puts a late evening slot on the local date, not the UTC one', () => {
    const [group] = groupSlots(
      [slot('2026-05-04T21:30:00Z', '2026-05-04T22:30:00Z')],
      'Europe/Kyiv',
      'en-GB',
      NOW,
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
      NOW,
    );
    expect(groups.map((g) => g.dateKey)).toEqual(['2026-10-25', '2026-10-26']);
    expect(groups[0].slots.map((s) => s.label)).toEqual([
      '00:30–01:30',
      '23:30–00:30',
    ]);
  });
});

describe('texts of a moment', () => {
  const zone = ['Europe/Kyiv', 'en-GB'] as const;

  it('gives a slot its date and range', () => {
    const text = slotText(
      '2026-05-04T07:00:00Z',
      '2026-05-04T09:00:00Z',
      ...zone,
      NOW,
    );
    expect(text).toContain('4 May');
    expect(text.endsWith(', 10:00–12:00')).toBe(true);
  });

  it('gives a moment its date and time in the network time zone', () => {
    const text = momentText('2026-05-04T15:00:00Z', ...zone, NOW);
    expect(text).toContain('4 May');
    expect(text.endsWith(', 18:00')).toBe(true);
  });

  it('says today by the day of the network, not of UTC', () => {
    // 00:30 on the 3rd in Kyiv, still the 2nd in UTC.
    const now = new Date('2026-05-02T21:30:00Z');
    expect(momentText('2026-05-03T15:00:00Z', ...zone, now)).toBe(
      'Today, 18:00',
    );
    expect(momentText('2026-05-02T15:00:00Z', ...zone, now)).toContain('2 May');
    expect(momentText('2026-05-03T15:00:00Z', 'Europe/Kyiv', 'uk', now)).toBe(
      'Сьогодні, 18:00',
    );
  });

  it('leaves the day out of a deadline today', () => {
    expect(deadlineText('2026-05-03T15:00:00Z', ...zone, NOW)).toBe('18:00');
    expect(deadlineText('2026-05-04T15:00:00Z', ...zone, NOW)).toBe(
      '4 May, 18:00',
    );
  });

  it('writes the year of a past day only when it is another year', () => {
    expect(pastDayText('2026-03-08T07:00:00Z', ...zone, NOW)).toBe('8 March');
    // Already the new year in the network time zone.
    expect(pastDayText('2025-12-31T23:30:00Z', ...zone, NOW)).toBe('1 January');
    expect(pastDayText('2025-02-14T07:00:00Z', ...zone, NOW)).toBe(
      '14 February 2025',
    );
  });

  it('writes the day of a timeline only where it changes', () => {
    const [first, second, third] = timelineTexts(
      ['2026-05-03T07:00:00Z', '2026-05-03T08:00:00Z', '2026-05-04T07:00:00Z'],
      ...zone,
      NOW,
    );
    expect(first).toBe('Today, 10:00');
    expect(second).toBe('11:00');
    expect(third).toContain('4 May, 10:00');
  });
});

describe('deliveryTotals', () => {
  it('adds the delivery cost without a free-shipping promotion', () => {
    expect(deliveryTotals('1000', '150', false)).toEqual({
      discount: 0n,
      total: 1150n,
    });
  });

  it('cancels the delivery cost with free shipping', () => {
    expect(deliveryTotals('1000', '150', true)).toEqual({
      discount: -150n,
      total: 1000n,
    });
  });

  it('has no discount for a free pickup', () => {
    expect(deliveryTotals('1000', '0', true).discount).toBe(0n);
  });
});
