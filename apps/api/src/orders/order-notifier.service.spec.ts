import { Logger } from '@nestjs/common';
import { InvalidNotificationError } from '../notifications/notification-templates.js';
import type { Transaction } from '../database/database.module.js';
import type { OrderEvent } from './order-state-machine.js';
import { OrderNotifier } from './order-notifier.service.js';
import type { OrderRow } from './orders.schema.js';

const tx = {} as Transaction;
const ORDER_ID = '0190a5b0-0000-7000-8000-000000000001';

const baseOrder = {
  id: ORDER_ID,
  number: 'R123456789',
  token: 'tok/en+1',
  locationId: 'loc',
  contactName: 'Olena',
  contactEmail: 'olena@example.com',
  contactPhone: '067 123 45 67',
  locale: 'uk',
  state: 'confirmed',
  paymentMethod: 'in_store',
  paymentState: 'pending',
  total: 123456n,
  pickupExpiresAt: new Date('2026-12-05T15:30:00.000Z'),
} as unknown as OrderRow;

function setup(method: 'pickup' | 'courier' = 'pickup') {
  const enqueue = vi.fn().mockResolvedValue('id');
  const forOrder = vi.fn().mockResolvedValue({
    shipment: {
      method,
      slotStart: method === 'courier' ? new Date('2026-12-05T10:00:00Z') : null,
      slotEnd: method === 'courier' ? new Date('2026-12-05T12:00:00Z') : null,
    },
  });
  const storeContact = vi
    .fn()
    .mockResolvedValue({ name: 'Store', address: 'Street 1', phone: null });
  const notifier = new OrderNotifier(
    { enqueue } as never,
    { forOrder } as never,
    { storeContact } as never,
    {
      read: vi.fn().mockResolvedValue({
        currency: 'UAH',
        timeZone: 'Europe/Kyiv',
        defaultLocale: null,
      }),
    } as never,
    {
      get: (key: string) =>
        key === 'STOREFRONT_URL' ? 'https://shop.example.com' : 'en',
    } as never,
  );
  return { notifier, enqueue, forOrder, storeContact };
}

const run = (
  notifier: OrderNotifier,
  event: OrderEvent,
  order: Partial<OrderRow> = {},
  previousState: OrderRow['state'] = 'confirmed',
  actor: string | null = 'user-1',
) =>
  notifier.stateChanged(tx, { ...baseOrder, ...order }, event, {
    previousState,
    actor,
  });

describe('OrderNotifier', () => {
  afterEach(() => vi.restoreAllMocks());

  it('queues nothing without any contact', async () => {
    const { notifier, enqueue } = setup();
    await run(notifier, 'confirm', { contactEmail: null, contactPhone: null });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('passes the phone of an order without an email', async () => {
    const { notifier, enqueue } = setup();
    await run(notifier, 'confirm', { contactEmail: null });
    expect(enqueue.mock.calls[0]![1].to).toEqual({
      email: null,
      phone: '067 123 45 67',
    });
  });

  it.each([
    ['confirm', 'pending', null, false],
    ['confirm', 'paid', null, true],
    ['confirm', 'pending', 'user-1', true],
    ['cancel', 'pending', null, false],
    ['cancel', 'pending', 'user-1', true],
    ['mark_ready', 'pending', 'user-1', true],
    ['expire_pickup', 'pending', null, true],
  ] as const)(
    '%s of a %s order by %s: phone %s',
    async (event, paymentState, actor, phone) => {
      const { notifier, enqueue } = setup();
      await run(notifier, event, { paymentState }, 'placed', actor);
      expect(enqueue.mock.calls[0]![1].to).toEqual({
        email: 'olena@example.com',
        phone: phone ? '067 123 45 67' : null,
      });
    },
  );

  it('gives the pickup messages the deadline they are useless after', async () => {
    const { notifier, enqueue } = setup();
    await run(notifier, 'mark_ready');
    await notifier.pickupReminder(tx, baseOrder);
    await run(notifier, 'expire_pickup');
    expect(enqueue.mock.calls.map((call) => call[1].expiresAt)).toEqual([
      baseOrder.pickupExpiresAt,
      // 15 minutes earlier.
      new Date('2026-12-05T15:15:00.000Z'),
      undefined,
    ]);
  });

  it('queues nothing for the counter sale event, even with an email', async () => {
    const { notifier, enqueue } = setup('pickup');
    await run(notifier, 'sell', { contactName: null });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('queues nothing for start_assembly and for a pickup complete', async () => {
    const { notifier, enqueue } = setup('pickup');
    await run(notifier, 'start_assembly');
    await run(notifier, 'complete');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('sends order.delivered for a courier complete', async () => {
    const { notifier, enqueue } = setup('courier');
    await run(notifier, 'complete');
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1].template).toBe('order.delivered');
  });

  it.each([
    ['confirm', 'order.confirmed'],
    ['mark_ready', 'order.ready_for_pickup'],
    ['dispatch', 'order.in_delivery'],
    ['cancel', 'order.cancelled'],
    ['expire_pickup', 'order.pickup_expired'],
  ] as const)('maps %s to %s', async (event, template) => {
    const { notifier, enqueue } = setup('courier');
    await run(notifier, event);
    const input = enqueue.mock.calls[0]![1];
    expect(input.template).toBe(template);
    expect(input.to).toEqual({
      email: 'olena@example.com',
      phone: '067 123 45 67',
    });
    expect(input.locale).toBe('uk');
    expect(input.orderId).toBe(ORDER_ID);
    expect(input.dedupeKey).toBe(`order:${ORDER_ID}:${event}`);
    expect(input.variables.orderUrl).toBe(
      'https://shop.example.com/uk/orders/tok%2Fen%2B1',
    );
  });

  it('falls back to the default locale and passes the amounts raw', async () => {
    const { notifier, enqueue } = setup();
    await run(notifier, 'confirm', { locale: null });
    const input = enqueue.mock.calls[0]![1];
    expect(input.locale).toBe('en');
    expect(input.variables).toMatchObject({
      total: '123456',
      currency: 'UAH',
      method: 'pickup',
      timeZone: 'Europe/Kyiv',
    });
    expect(input.variables.slotStart).toBeUndefined();
  });

  it('passes the delivery window of a courier shipment', async () => {
    const { notifier, enqueue } = setup('courier');
    await run(notifier, 'dispatch');
    expect(enqueue.mock.calls[0]![1].variables).toMatchObject({
      slotStart: '2026-12-05T10:00:00.000Z',
      slotEnd: '2026-12-05T12:00:00.000Z',
    });
  });

  it('cancel reason is unpaid only for a system cancel of an unpaid online order', async () => {
    const { notifier, enqueue } = setup();
    const online = {
      paymentMethod: 'online',
      paymentState: 'pending',
    } as const;
    await run(notifier, 'cancel', online, 'placed', null);
    await run(notifier, 'cancel', online, 'placed', 'user-1');
    await run(notifier, 'cancel', online, 'confirmed', null);
    await run(
      notifier,
      'cancel',
      { ...online, paymentState: 'paid' },
      'placed',
      null,
    );
    await run(notifier, 'cancel', {}, 'placed', null);
    expect(enqueue.mock.calls.map((call) => call[1].variables.reason)).toEqual([
      'unpaid',
      'store',
      'store',
      'store',
      'store',
    ]);
  });

  it('logs an invalid notification without the address and carries on', async () => {
    const { notifier, enqueue } = setup();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    enqueue.mockRejectedValue(new InvalidNotificationError('bad variables'));
    await expect(run(notifier, 'confirm')).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    const message = String(error.mock.calls[0]![0]);
    expect(message).toContain('R123456789');
    expect(message).toContain('order.confirmed');
    expect(message).not.toContain('olena@example.com');
  });

  it('rethrows any other error', async () => {
    const { notifier, enqueue } = setup();
    enqueue.mockRejectedValue(new Error('connection lost'));
    await expect(run(notifier, 'confirm')).rejects.toThrow('connection lost');
  });

  describe('pickupReminder', () => {
    it('queues the reminder with the deadline and a per-order dedupe key', async () => {
      const { notifier, enqueue } = setup();
      await notifier.pickupReminder(tx, baseOrder);
      expect(enqueue).toHaveBeenCalledTimes(1);
      const input = enqueue.mock.calls[0]![1];
      expect(input.template).toBe('order.pickup_reminder');
      expect(input.to).toEqual({
        email: 'olena@example.com',
        phone: '067 123 45 67',
      });
      expect(input.locale).toBe('uk');
      expect(input.orderId).toBe(ORDER_ID);
      expect(input.dedupeKey).toBe(`order:${ORDER_ID}:pickup_reminder`);
      expect(input.variables).toMatchObject({
        storeName: 'Store',
        pickupUntil: '2026-12-05T15:30:00.000Z',
        timeZone: 'Europe/Kyiv',
        orderUrl: 'https://shop.example.com/uk/orders/tok%2Fen%2B1',
      });
    });

    it('says whether a message was queued', async () => {
      const { notifier, enqueue } = setup();
      expect(await notifier.pickupReminder(tx, baseOrder)).toBe(true);
      enqueue.mockResolvedValue(null);
      expect(await notifier.pickupReminder(tx, baseOrder)).toBe(false);
    });

    it('logs an invalid notification without the address and carries on', async () => {
      const { notifier, enqueue } = setup();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      enqueue.mockRejectedValue(new InvalidNotificationError('bad variables'));
      await expect(notifier.pickupReminder(tx, baseOrder)).resolves.toBe(false);
      const message = String(error.mock.calls[0]![0]);
      expect(message).toContain('R123456789');
      expect(message).toContain('order.pickup_reminder');
      expect(message).not.toContain('olena@example.com');
    });

    it('rethrows any other error', async () => {
      const { notifier, enqueue } = setup();
      enqueue.mockRejectedValue(new Error('connection lost'));
      await expect(notifier.pickupReminder(tx, baseOrder)).rejects.toThrow(
        'connection lost',
      );
    });
  });

  describe('fiscalReceipt', () => {
    const receipt = {
      orderId: ORDER_ID,
      documentId: 'doc-1',
      kind: 'sale' as const,
      fiscalNumber: 'FN-1',
      receiptUrl: null,
      registeredAt: new Date('2026-12-05T15:30:00.000Z'),
      amount: 150n,
      lines: [
        {
          kind: 'item' as const,
          name: 'Rose',
          sku: null,
          quantity: 2,
          amount: 100n,
        },
        {
          kind: 'shipping' as const,
          name: '',
          sku: null,
          quantity: 1,
          amount: 50n,
        },
      ],
    };
    const withOrder = (order: Partial<OrderRow> | null) =>
      ({
        select: () => ({
          from: () => ({
            where: () =>
              Promise.resolve(order ? [{ ...baseOrder, ...order }] : []),
          }),
        }),
      }) as unknown as Transaction;

    it('queues the receipt mail of a sale with the document as dedupe key', async () => {
      const { notifier, enqueue } = setup();
      await notifier.fiscalReceipt(withOrder({}), receipt);
      const input = enqueue.mock.calls[0]![1];
      expect(input.template).toBe('order.fiscal_receipt');
      expect(input.to).toEqual({ email: 'olena@example.com' });
      expect(input.locale).toBe('uk');
      expect(input.dedupeKey).toBe('fiscal:doc-1');
      expect(input.variables).toMatchObject({
        fiscalNumber: 'FN-1',
        total: '150',
        currency: 'UAH',
        timeZone: 'Europe/Kyiv',
        lines: [
          { name: 'Rose', quantity: 2, amount: '100' },
          { name: '', quantity: 1, amount: '50' },
        ],
      });
      expect(input.variables.receiptUrl).toBeUndefined();
    });

    it('uses the return template and passes the receipt link', async () => {
      const { notifier, enqueue } = setup();
      await notifier.fiscalReceipt(withOrder({}), {
        ...receipt,
        kind: 'return',
        receiptUrl: 'https://check.example.com/r/1',
      });
      const input = enqueue.mock.calls[0]![1];
      expect(input.template).toBe('order.fiscal_return_receipt');
      expect(input.variables.receiptUrl).toBe('https://check.example.com/r/1');
    });

    it.each(['javascript:alert(1)', 'not a url', 'ftp://x.example.com/r'])(
      'sends the mail without the receipt link %s',
      async (receiptUrl) => {
        const { notifier, enqueue } = setup();
        await notifier.fiscalReceipt(withOrder({}), { ...receipt, receiptUrl });
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue.mock.calls[0]![1].variables.receiptUrl).toBeUndefined();
      },
    );

    it('queues nothing without an email', async () => {
      const { notifier, enqueue } = setup();
      await notifier.fiscalReceipt(withOrder({ contactEmail: null }), receipt);
      expect(enqueue).not.toHaveBeenCalled();
    });

    it('logs an invalid notification without the address and carries on', async () => {
      const { notifier, enqueue } = setup();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      enqueue.mockRejectedValue(new InvalidNotificationError('bad'));
      await expect(
        notifier.fiscalReceipt(withOrder({}), receipt),
      ).resolves.toBeUndefined();
      const message = String(error.mock.calls[0]![0]);
      expect(message).toContain('R123456789');
      expect(message).toContain('order.fiscal_receipt');
      expect(message).not.toContain('olena@example.com');
    });
  });
});
