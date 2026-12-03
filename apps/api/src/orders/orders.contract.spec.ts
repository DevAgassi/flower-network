import { describe, expect, it } from 'vitest';
import { placeOrderRequestSchema } from './orders.contract.js';

const contact = { name: 'Ann', phone: '+380 44 123 45 67' };
const recipient = { name: 'Olena', phone: '+380 67 111 22 33' };
const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1',
  latitude: 50.45,
  longitude: 30.52,
};

const parse = (shipment: object, paymentMethod?: string) =>
  placeOrderRequestSchema.safeParse({
    contact,
    shipment,
    paymentMethod:
      paymentMethod ??
      ((shipment as { method: string }).method === 'courier'
        ? 'online'
        : 'in_store'),
  });

describe('placeOrderRequestSchema payment method (PAY-01)', () => {
  it('requires a known payment method', () => {
    expect(
      placeOrderRequestSchema.safeParse({
        contact,
        shipment: { method: 'pickup' },
      }).success,
    ).toBe(false);
    expect(parse({ method: 'pickup' }, 'cash').success).toBe(false);
  });

  it('accepts online for both methods and in_store for a pickup', () => {
    expect(parse({ method: 'pickup' }, 'online').success).toBe(true);
    expect(parse({ method: 'pickup' }, 'in_store').success).toBe(true);
    expect(parse(courier, 'online').success).toBe(true);
  });

  it('refuses in_store for a courier order', () => {
    const result = parse(courier, 'in_store');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['paymentMethod'],
      message: 'Paying in the store is only for pickup orders',
    });
  });
});

describe('placeOrderRequestSchema shipment extras (FUL-04)', () => {
  it('rejects isAnonymous without a recipient, on the right path', () => {
    for (const shipment of [
      { method: 'pickup', isAnonymous: true },
      { ...courier, isAnonymous: true },
    ]) {
      const result = parse(shipment);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({
        path: ['shipment', 'isAnonymous'],
        message: 'isAnonymous needs a recipient',
      });
    }
  });

  it('accepts isAnonymous with a recipient and isAnonymous false alone', () => {
    expect(
      parse({ method: 'pickup', recipient, isAnonymous: true }).success,
    ).toBe(true);
    expect(parse({ ...courier, isAnonymous: false }).success).toBe(true);
  });

  it('rejects a blank or too long card, accepts a multi-line one', () => {
    expect(parse({ method: 'pickup', cardMessage: ' \n ' }).success).toBe(
      false,
    );
    expect(
      parse({ method: 'pickup', cardMessage: 'x'.repeat(501) }).success,
    ).toBe(false);
    expect(
      parse({ method: 'pickup', cardMessage: 'x'.repeat(500) }).success,
    ).toBe(true);
    expect(parse({ ...courier, cardMessage: 'Hi\nBye' }).success).toBe(true);
  });

  it('accepts a pickup with a card only', () => {
    expect(parse({ method: 'pickup', cardMessage: 'Hello' }).success).toBe(
      true,
    );
  });

  it('rejects a recipient with a bad phone or blank name', () => {
    expect(
      parse({ method: 'pickup', recipient: { ...recipient, phone: 'x' } })
        .success,
    ).toBe(false);
    expect(
      parse({ method: 'pickup', recipient: { ...recipient, name: ' ' } })
        .success,
    ).toBe(false);
  });
});
