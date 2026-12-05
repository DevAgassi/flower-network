import { Registry } from '@prometheus-io/client';
import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../config/app-config.module.js';
import type { OrderStateChangedPayload } from '../orders/order-events.js';
import { POS_FEED_MAX_LIFETIME_MS, POS_FEED_PING_MS } from './pos-feed.js';
import { PosFeed } from './pos-feed.service.js';

const STORE_A = '0190a5b0-0000-7000-8000-0000000000aa';
const STORE_B = '0190a5b0-0000-7000-8000-0000000000bb';

const message = (
  locationId: string,
  number: string,
): OrderStateChangedPayload => ({
  orderId: '0190a5b0-0000-7000-8000-000000000001',
  number,
  locationId,
  channel: 'online',
  event: 'confirm',
  previousState: 'placed',
  state: 'confirmed',
  shipmentMethod: null,
  occurredAt: new Date().toISOString(),
});

/** A feed whose Redis subscriber is a stub. */
class TestFeed extends PosFeed {
  readonly client = {
    on: vi.fn(),
    subscribe: vi.fn().mockResolvedValue(1),
    quit: vi.fn().mockResolvedValue('OK'),
    disconnect: vi.fn(),
    status: 'ready',
  };
  connects = 0;
  protected override connect(): Redis {
    this.connects++;
    return this.client as unknown as Redis;
  }
}

const create = () => {
  const registry = new Registry();
  const feed = new TestFeed(
    { get: () => 'redis://stub' } as unknown as AppConfigService,
    registry,
  );
  return { feed, registry };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('PosFeed', () => {
  it('emits ready first, then only the events of its store', async () => {
    const { feed } = create();
    const a: { type?: string; data?: unknown }[] = [];
    const b: { type?: string; data?: unknown }[] = [];
    const subA = (await feed.open(STORE_A)).subscribe((e) => a.push(e));
    const subB = (await feed.open(STORE_B)).subscribe((e) => b.push(e));
    feed.dispatch(JSON.stringify(message(STORE_A, 'R000000001')));
    feed.dispatch(JSON.stringify(message(STORE_B, 'R000000002')));
    expect(a.map((e) => e.type)).toEqual(['ready', 'order']);
    expect(a[0]).toMatchObject({ retry: 3000 });
    expect(a[1]!.data).toMatchObject({
      number: 'R000000001',
      state: 'confirmed',
    });
    expect(a[1]!.data).not.toHaveProperty('locationId');
    expect(b.map((e) => e.type)).toEqual(['ready', 'order']);
    expect(b[1]!.data).toMatchObject({ number: 'R000000002' });
    subA.unsubscribe();
    subB.unsubscribe();
  });

  it('opens one subscriber connection for all streams', async () => {
    const { feed } = create();
    await feed.open(STORE_A);
    await feed.open(STORE_B);
    expect(feed.connects).toBe(1);
    expect(feed.client.subscribe).toHaveBeenCalledTimes(1);
  });

  it('sends ready again to every stream when the subscriber reconnects', async () => {
    const { feed } = create();
    const a: { type?: string }[] = [];
    const b: { type?: string }[] = [];
    (await feed.open(STORE_A)).subscribe((e) => a.push(e));
    (await feed.open(STORE_B)).subscribe((e) => b.push(e));
    const onReady = feed.client.on.mock.calls.find(
      ([name]) => name === 'ready',
    );
    (onReady![1] as () => void)();
    expect(a.map((e) => e.type)).toEqual(['ready', 'ready']);
    expect(b.map((e) => e.type)).toEqual(['ready', 'ready']);
  });

  it('ignores malformed messages', async () => {
    const { feed } = create();
    const events: unknown[] = [];
    (await feed.open(STORE_A)).subscribe((e) => events.push(e));
    feed.dispatch('not json');
    feed.dispatch('{"number":"R1"}');
    expect(events).toHaveLength(1);
  });

  it('pings, completes after 15 minutes and counts streams and events', async () => {
    vi.useFakeTimers();
    const { feed, registry } = create();
    const types: (string | undefined)[] = [];
    let completed = false;
    const sub = (await feed.open(STORE_A)).subscribe({
      next: (e) => types.push(e.type),
      complete: () => {
        completed = true;
      },
    });
    feed.dispatch(JSON.stringify(message(STORE_A, 'R000000001')));
    vi.advanceTimersByTime(POS_FEED_PING_MS);
    expect(types).toEqual(['ready', 'order', 'ping']);
    let metrics = await registry.metrics();
    expect(metrics).toContain('pos_feed_streams 1');
    expect(metrics).toContain('pos_feed_events_total 1');
    vi.advanceTimersByTime(POS_FEED_MAX_LIFETIME_MS);
    expect(completed).toBe(true);
    sub.unsubscribe();
    metrics = await registry.metrics();
    expect(metrics).toContain('pos_feed_streams 0');
  });

  it('stops delivering after the subscriber leaves', async () => {
    const { feed } = create();
    const events: unknown[] = [];
    const sub = (await feed.open(STORE_A)).subscribe((e) => events.push(e));
    sub.unsubscribe();
    feed.dispatch(JSON.stringify(message(STORE_A, 'R000000001')));
    expect(events).toHaveLength(1);
  });

  it('retries the connection on the next stream after a failure', async () => {
    const { feed } = create();
    feed.client.subscribe.mockRejectedValueOnce(new Error('down'));
    await expect(feed.open(STORE_A)).rejects.toThrow('down');
    expect(feed.client.disconnect).toHaveBeenCalled();
    await feed.open(STORE_A);
    expect(feed.connects).toBe(2);
  });

  it('ends open streams before the HTTP server closes', async () => {
    const { feed, registry } = create();
    let completed = false;
    (await feed.open(STORE_A)).subscribe({
      complete: () => {
        completed = true;
      },
    });
    feed.beforeApplicationShutdown();
    expect(completed).toBe(true);
    expect(await registry.getSingleMetricAsString('pos_feed_streams')).toMatch(
      /pos_feed_streams 0/,
    );
  });

  it('quits the subscriber on shutdown', async () => {
    const { feed } = create();
    await feed.open(STORE_A);
    await feed.onApplicationShutdown();
    expect(feed.client.quit).toHaveBeenCalled();
  });
});
