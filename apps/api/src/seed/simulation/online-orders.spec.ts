import { describe, expect, it } from 'vitest';
import { distanceMeters } from '../../fulfillment/shipping-options.js';
import { DELIVERY_SCHEDULE, DELIVERY_ZONES } from '../network-data.js';
import { Random } from '../random.js';
import {
  courierRadius,
  courierWindows,
  planAddress,
  planBuyer,
  planCourierPoint,
  planFlow,
  planOnlineLines,
  planOutcome,
  placementTimes,
  type SeedCustomer,
} from './online-orders.js';

const MINUTE_MS = 60_000;
/** A fixed day: local time = UTC + 3 hours (the tests need no real zone). */
const localAt = (hour: number, minute: number) =>
  new Date(Date.UTC(2026, 5, 1, hour - 3, minute));

const sellable = {
  prices: new Map<string, bigint>([
    ['rose', 100n],
    ['tulip', 80n],
    ['kit', 900n],
    ['mto', 700n],
  ]),
  kitIds: new Set(['kit']),
};
const madeToOrder = [
  { id: 'mto', components: [{ variantId: 'rose', qty: 5 }] },
];

describe('planOnlineLines', () => {
  const plan = (stock: Map<string, number>, seed: number) =>
    planOnlineLines(
      stock,
      sellable,
      madeToOrder,
      () => 1,
      () => 'flowers',
      new Random(seed),
    );

  it('plans 1-3 distinct sellable lines and never more than the stock holds', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const stock = new Map([
        ['rose', 12],
        ['tulip', 5],
        ['kit', 2],
        ['hidden', 9],
      ]);
      const before = new Map(stock);
      const lines = plan(stock, seed);
      const ids = lines.map((l) => l.variantId);
      expect(lines.length).toBeGreaterThanOrEqual(1);
      expect(lines.length).toBeLessThanOrEqual(3);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).not.toContain('hidden');
      // Every key ends non-negative: the plan fits the stock.
      for (const qty of stock.values()) expect(qty).toBeGreaterThanOrEqual(0);
      for (const l of lines) {
        expect(l.qty).toBeGreaterThanOrEqual(1);
        if (l.variantId === 'tulip' || l.variantId === 'kit') {
          expect(stock.get(l.variantId)).toBe(before.get(l.variantId)! - l.qty);
        }
      }
    }
  });

  it('takes the components of a made-to-order kit from the stock', () => {
    let seen = false;
    for (let seed = 1; seed <= 200; seed++) {
      const stock = new Map([['rose', 20]]);
      const lines = plan(stock, seed);
      const kit = lines.find((l) => l.variantId === 'mto');
      const roses = lines.find((l) => l.variantId === 'rose');
      if (!kit) continue;
      seen = true;
      expect(stock.get('rose')).toBe(20 - kit.qty * 5 - (roses?.qty ?? 0));
    }
    expect(seen).toBe(true);
  });

  it('offers a made-to-order kit only while its components are available', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const lines = plan(new Map([['rose', 4]]), seed);
      expect(lines.map((l) => l.variantId)).not.toContain('mto');
    }
  });

  it('plans nothing from an empty or unsellable stock', () => {
    expect(plan(new Map(), 1)).toEqual([]);
    expect(plan(new Map([['hidden', 5]]), 1)).toEqual([]);
  });

  it('draws bouquets in about half of the lines when they are on offer', () => {
    let kits = 0;
    let all = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const stock = new Map([
        ['rose', 200],
        ['tulip', 200],
        ['kit', 200],
      ]);
      for (const l of plan(stock, seed)) {
        all++;
        if (l.variantId === 'kit' || l.variantId === 'mto') kits++;
      }
    }
    expect(kits / all).toBeGreaterThan(0.4);
    expect(kits / all).toBeLessThan(0.6);
  });
});

describe('courierRadius', () => {
  it('is the farthest zone whose minimum the goods cover', () => {
    expect(courierRadius(DELIVERY_ZONES, 0n)).toBe(3000);
    expect(courierRadius(DELIVERY_ZONES, 49_999n)).toBe(3000);
    expect(courierRadius(DELIVERY_ZONES, 50_000n)).toBe(7000);
    expect(courierRadius(DELIVERY_ZONES, 100_000n)).toBe(12_000);
  });

  it('is null when no zone takes the order', () => {
    expect(
      courierRadius([{ radiusM: 3000, minOrderTotal: 10n }], 5n),
    ).toBeNull();
  });
});

describe('planCourierPoint', () => {
  it('stays inside the radius, away from the store, whatever the bearing', () => {
    const store = { latitude: 50.45, longitude: 30.52 };
    for (let seed = 1; seed <= 300; seed++) {
      const radius = [3000, 7000, 12_000][seed % 3]!;
      const point = planCourierPoint(store, radius, new Random(seed));
      const distance = distanceMeters(store, point);
      expect(distance).toBeLessThanOrEqual(radius);
    }
  });

  it('reaches the outer bands when the radius allows', () => {
    const store = { latitude: 50.45, longitude: 30.52 };
    const far = Array.from({ length: 200 }, (_, i) =>
      distanceMeters(store, planCourierPoint(store, 12_000, new Random(i + 1))),
    ).filter((d) => d > 7000);
    expect(far.length).toBeGreaterThan(20);
  });
});

describe('planAddress', () => {
  it('is a short street address', () => {
    const address = planAddress(new Random(3));
    expect(address.length).toBeGreaterThan(5);
    expect(address.length).toBeLessThan(80);
  });
});

describe('courierWindows', () => {
  it('keeps the windows that start at 16:00 or later', () => {
    const monday = courierWindows(1, localAt);
    expect(monday).toHaveLength(2);
    expect(monday[0]!.startsAt).toEqual(localAt(16, 0));
    expect(monday[1]!.endsAt).toEqual(localAt(20, 0));
    expect(monday.every((w) => w.capacity === 4)).toBe(true);
  });

  it('has none on Sunday (11-14 and 14-17)', () => {
    expect(courierWindows(7, localAt)).toEqual([]);
  });

  it('reads the schedule it is given', () => {
    const schedule = [
      { weekday: 2, startsAt: '15:59', endsAt: '17:00', capacity: 1 },
      { weekday: 2, startsAt: '16:00', endsAt: '17:00', capacity: 2 },
    ];
    expect(courierWindows(2, localAt, schedule)).toHaveLength(1);
    expect(DELIVERY_SCHEDULE.length).toBeGreaterThan(5);
  });
});

describe('planBuyer', () => {
  const customers: SeedCustomer[] = [
    {
      id: 'c1',
      email: 'customer.1@seed.flower.test',
      name: 'Olena',
      phone: '+380 50 000 00 00',
    },
    { id: 'c2', email: 'customer.2@seed.flower.test', name: null, phone: null },
    // Signs in by phone.
    { id: 'c3', email: null, name: 'Andrii', phone: '+380 50 000 01 00' },
  ];
  const locales = { uk: 'uk', en: 'en' };

  it('links about 40 % of the orders to a customer, with their email', () => {
    let linked = 0;
    const n = 1000;
    for (let i = 0; i < n; i++) {
      const buyer = planBuyer(new Random(i + 1), customers, i, locales);
      if (buyer.customerId) {
        linked++;
        const customer = customers.find((c) => c.id === buyer.customerId)!;
        expect(buyer.contact.email).toBe(customer.email ?? undefined);
        // A customer without a profile still gets a name and a phone.
        expect(buyer.contact.name.length).toBeGreaterThan(0);
        expect(buyer.contact.phone.length).toBeGreaterThan(4);
        if (customer.name) expect(buyer.contact.name).toBe(customer.name);
      }
    }
    expect(linked / n).toBeGreaterThan(0.35);
    expect(linked / n).toBeLessThan(0.45);
  });

  it('gives guests a name and phone, half of them an email', () => {
    let withEmail = 0;
    let guests = 0;
    for (let i = 0; i < 1000; i++) {
      const buyer = planBuyer(new Random(i + 1), [], i, locales);
      guests++;
      expect(buyer.customerId).toBeUndefined();
      expect(buyer.contact.phone).toMatch(/^\+380 \d\d \d{3} \d\d \d\d$/);
      if (buyer.contact.email) {
        withEmail++;
        expect(buyer.contact.email).toBe(`guest.${i}@seed.flower.test`);
      }
    }
    expect(withEmail / guests).toBeGreaterThan(0.45);
    expect(withEmail / guests).toBeLessThan(0.55);
  });

  it('names another recipient on about 30 %, anonymous ones carry a recipient', () => {
    let recipients = 0;
    const n = 1000;
    for (let i = 0; i < n; i++) {
      const buyer = planBuyer(new Random(i + 1), [], i, locales);
      if (buyer.recipient) recipients++;
      if (buyer.isAnonymous) expect(buyer.recipient).toBeDefined();
      if (buyer.cardMessage) expect(buyer.recipient).toBeDefined();
    }
    expect(recipients / n).toBeGreaterThan(0.25);
    expect(recipients / n).toBeLessThan(0.35);
  });

  it('writes in Ukrainian about 70 % and falls back to the locale the network has', () => {
    let uk = 0;
    const n = 1000;
    for (let i = 0; i < n; i++) {
      if (planBuyer(new Random(i + 1), [], i, locales).locale === 'uk') uk++;
    }
    expect(uk / n).toBeGreaterThan(0.65);
    expect(uk / n).toBeLessThan(0.75);
    expect(planBuyer(new Random(1), [], 1, { uk: 'uk' }).locale).toBe('uk');
    expect(planBuyer(new Random(1), [], 1, {}).locale).toBeUndefined();
  });
});

describe('placementTimes', () => {
  it('is ascending and ends before the staff cancel at 14:45', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const count = 1 + (seed % 5);
      const times = placementTimes(localAt(11, 0), count, new Random(seed));
      expect(times).toHaveLength(count);
      for (let i = 1; i < times.length; i++) {
        expect(times[i]!.getTime()).toBeGreaterThanOrEqual(
          times[i - 1]!.getTime(),
        );
      }
      expect(times[0]!.getTime()).toBeGreaterThanOrEqual(
        localAt(11, 0).getTime(),
      );
      // Plus the abandon deadline of 15 minutes.
      expect(times[count - 1]!.getTime() + 15 * MINUTE_MS).toBeLessThan(
        localAt(14, 45).getTime(),
      );
    }
  });
});

describe('planOutcome', () => {
  it('abandons about 8 % of online orders and cancels about 2 % of the rest', () => {
    let abandoned = 0;
    let cancelled = 0;
    const n = 20_000;
    const random = new Random(5);
    for (let i = 0; i < n; i++) {
      const outcome = planOutcome('online', random);
      if (outcome === 'abandoned') abandoned++;
      if (outcome === 'staff_cancel') cancelled++;
    }
    expect(abandoned / n).toBeGreaterThan(0.07);
    expect(abandoned / n).toBeLessThan(0.09);
    expect(cancelled / (n - abandoned)).toBeGreaterThan(0.015);
    expect(cancelled / (n - abandoned)).toBeLessThan(0.025);
  });

  it('never abandons an order paid in the store', () => {
    const random = new Random(9);
    for (let i = 0; i < 2000; i++) {
      expect(planOutcome('in_store', random)).not.toBe('abandoned');
    }
  });
});

describe('planFlow', () => {
  const slot = { startsAt: localAt(16, 0), endsAt: localAt(18, 0) };

  it('prepares a pickup 15:05-15:25 and hands it over 16:00-19:30', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const flow = planFlow(
        { method: 'pickup', paymentMethod: 'in_store', slot: null, localAt },
        new Random(seed),
      );
      expect(flow.startAssemblyAt.getTime()).toBeGreaterThanOrEqual(
        localAt(15, 5).getTime(),
      );
      expect(flow.startAssemblyAt.getTime()).toBeLessThan(
        localAt(15, 15).getTime(),
      );
      expect(flow.readyAt!.getTime()).toBeGreaterThanOrEqual(
        localAt(15, 15).getTime(),
      );
      expect(flow.readyAt!.getTime()).toBeLessThan(localAt(15, 25).getTime());
      expect(flow.counterMethod).not.toBeNull();
      expect(flow.dispatchAt).toBeNull();
      if (flow.handoverAt) {
        expect(flow.handoverAt.getTime()).toBeGreaterThanOrEqual(
          localAt(16, 0).getTime(),
        );
        expect(flow.handoverAt.getTime()).toBeLessThan(
          localAt(19, 30).getTime(),
        );
      }
    }
  });

  it('leaves about 5 % of the pickups uncollected', () => {
    let uncollected = 0;
    const n = 20_000;
    const random = new Random(11);
    for (let i = 0; i < n; i++) {
      const flow = planFlow(
        { method: 'pickup', paymentMethod: 'online', slot: null, localAt },
        random,
      );
      expect(flow.counterMethod).toBeNull();
      if (!flow.handoverAt) uncollected++;
    }
    expect(uncollected / n).toBeGreaterThan(0.04);
    expect(uncollected / n).toBeLessThan(0.06);
  });

  it('dispatches 20 minutes before the slot and completes inside it', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const flow = planFlow(
        { method: 'courier', paymentMethod: 'online', slot, localAt },
        new Random(seed),
      );
      expect(flow.dispatchAt).toEqual(
        new Date(slot.startsAt.getTime() - 20 * MINUTE_MS),
      );
      expect(flow.completeAt!.getTime()).toBeGreaterThanOrEqual(
        slot.startsAt.getTime() + 10 * MINUTE_MS,
      );
      expect(flow.completeAt!.getTime()).toBeLessThanOrEqual(
        slot.endsAt.getTime() - 10 * MINUTE_MS,
      );
      expect(flow.readyAt).toBeNull();
      expect(flow.handoverAt).toBeNull();
      // The dispatch is after the preparation (15:25) and the sales start (15:30).
      expect(flow.dispatchAt!.getTime()).toBeGreaterThan(
        localAt(15, 30).getTime(),
      );
      expect(flow.deliveryFails).toBe(false);
    }
  });

  it('carries the failed-delivery decision of the caller, never for a pickup', () => {
    const courier = (deliveryFails: boolean) =>
      planFlow(
        {
          method: 'courier',
          paymentMethod: 'online',
          slot,
          localAt,
          deliveryFails,
        },
        new Random(3),
      );
    expect(courier(true).deliveryFails).toBe(true);
    expect(courier(false).deliveryFails).toBe(false);
    expect(
      planFlow(
        { method: 'pickup', paymentMethod: 'online', slot: null, localAt },
        new Random(3),
      ).deliveryFails,
    ).toBe(false);
  });

  it('refuses a courier order without a slot', () => {
    expect(() =>
      planFlow(
        { method: 'courier', paymentMethod: 'online', slot: null, localAt },
        new Random(1),
      ),
    ).toThrow();
  });
});
