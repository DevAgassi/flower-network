import { renderNotification } from './notification-renderer.js';
import {
  InvalidNotificationError,
  notificationTemplates,
  parseVariables,
} from './notification-templates.js';

const common = {
  number: 'R123456789',
  name: 'Olena',
  orderUrl: 'https://shop.example.com/uk/orders/abc_DEF-123',
};
const store = {
  storeName: 'Roses <Central>',
  storeAddress: '1 Main St',
};
const timeZone = 'Europe/Kyiv';

const samples: Record<string, Record<string, unknown>> = {
  'order.confirmed': {
    ...common,
    ...store,
    total: '123456',
    currency: 'UAH',
    method: 'pickup',
    timeZone,
  },
  'order.ready_for_pickup': {
    ...common,
    ...store,
    storePhone: '+380441234567',
    pickupUntil: '2026-12-05T15:30:00.000Z',
    timeZone,
  },
  'order.in_delivery': {
    ...common,
    slotStart: '2026-12-05T10:00:00.000Z',
    slotEnd: '2026-12-05T12:00:00.000Z',
    timeZone,
  },
  'order.delivered': { ...common },
  'order.cancelled': { ...common, reason: 'unpaid' },
  'order.pickup_expired': { ...common, storeName: store.storeName },
};

const orderTemplates = Object.keys(notificationTemplates).filter((id) =>
  id.startsWith('order.'),
);

describe('order templates', () => {
  it('has a sample for each of the six templates', () => {
    expect(orderTemplates.sort()).toEqual(Object.keys(samples).sort());
  });

  describe.each(orderTemplates)('%s', (id) => {
    it.each(['en', 'uk'])('renders in %s', (locale) => {
      const out = renderNotification(id, samples[id], [locale]);
      expect(out.subject).toContain('R123456789');
      expect(out.text).toContain(common.orderUrl);
      expect(out.html).toContain(`href="${common.orderUrl}"`);
      expect(out.text).not.toMatch(/\{|\}/);
    });
  });

  it('formats the total in the catalog locale and shows the store', () => {
    const en = renderNotification(
      'order.confirmed',
      samples['order.confirmed'],
      ['en'],
    );
    expect(en.text).toContain('UAH');
    expect(en.text).toContain('1,234.56');
    expect(en.text).toContain('Roses <Central>, 1 Main St');
    const uk = renderNotification(
      'order.confirmed',
      samples['order.confirmed'],
      ['uk'],
    );
    expect(uk.text).toContain('1\u00a0234,56');
    // The HTML part escapes display values.
    expect(uk.html).toContain('Roses &lt;Central&gt;');
  });

  it('shows the pickup deadline in the network time zone', () => {
    const out = renderNotification(
      'order.ready_for_pickup',
      samples['order.ready_for_pickup'],
      ['en'],
    );
    // 15:30Z is 17:30 in Kyiv in December.
    expect(out.text).toMatch(/5:30\sPM/);
    expect(out.text).toContain('+380441234567');
  });

  it('leaves the phone out when the store has none', () => {
    const out = renderNotification(
      'order.ready_for_pickup',
      { ...samples['order.ready_for_pickup'], storePhone: null },
      ['en'],
    );
    expect(out.text).not.toContain('Phone of the store');
  });

  it('shows the delivery window only with a slot', () => {
    const withSlot = renderNotification(
      'order.in_delivery',
      samples['order.in_delivery'],
      ['en'],
    );
    expect(withSlot.text).toContain('Expected delivery');
    expect(withSlot.text).toMatch(/12:00\sPM/);
    const without = renderNotification(
      'order.in_delivery',
      { ...common, timeZone },
      ['en'],
    );
    expect(without.text).not.toContain('Expected delivery');
    const courier = renderNotification(
      'order.confirmed',
      { ...samples['order.confirmed'], method: 'courier' },
      ['en'],
    );
    expect(courier.text).toContain('deliver it to your address');
    expect(courier.text).not.toContain('Expected delivery');
  });

  it('tells the two cancel reasons apart', () => {
    const unpaid = renderNotification(
      'order.cancelled',
      samples['order.cancelled'],
      ['en'],
    );
    expect(unpaid.text).toContain('online payment');
    const store = renderNotification(
      'order.cancelled',
      { ...common, reason: 'store' },
      ['en'],
    );
    expect(store.text).toContain('cancelled by the store');
  });

  it('escapes the action link in the HTML and keeps it raw in the text', () => {
    const url = 'https://shop.example.com/uk/orders/a?x=1&y="2"';
    const out = renderNotification(
      'order.delivered',
      { ...common, orderUrl: url },
      ['en'],
    );
    expect(out.html).toContain(
      'href="https://shop.example.com/uk/orders/a?x=1&amp;y=&quot;2&quot;"',
    );
    expect(out.text).toContain(url);
  });

  it.each([
    ['not an URL', { orderUrl: 'nope' }],
    ['javascript URL', { orderUrl: 'javascript:alert(1)' }],
    ['unknown time zone', { timeZone: 'Mars/Base' }],
    ['non-numeric total', { total: '12.5' }],
    ['bad currency', { currency: 'uah' }],
    ['unknown method', { method: 'drone' }],
    ['one end of the slot', { slotStart: '2026-12-05T10:00:00.000Z' }],
    ['extra variable', { extra: 1 }],
  ])('rejects %s', (_label, patch) => {
    expect(() =>
      parseVariables('order.confirmed', {
        ...samples['order.confirmed'],
        ...patch,
      }),
    ).toThrow(InvalidNotificationError);
  });
});
