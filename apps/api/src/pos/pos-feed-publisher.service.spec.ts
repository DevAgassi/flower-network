import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { OrderStateChangedPayload } from '../orders/order-events.js';
import { POS_FEED_CHANNEL } from './pos-feed.js';
import { PosFeedPublisher } from './pos-feed-publisher.service.js';

const payload = (occurredAt: Date): OrderStateChangedPayload => ({
  orderId: '0190a5b0-0000-7000-8000-000000000001',
  number: 'R123456789',
  locationId: '0190a5b0-0000-7000-8000-0000000000aa',
  channel: 'online',
  event: 'confirm',
  previousState: 'placed',
  state: 'confirmed',
  shipmentMethod: null,
  occurredAt: occurredAt.toISOString(),
});

describe('PosFeedPublisher', () => {
  it('publishes a fresh message to the feed channel', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const message = payload(new Date());
    await new PosFeedPublisher({ publish } as unknown as Redis).handle(message);
    expect(publish).toHaveBeenCalledWith(
      POS_FEED_CHANNEL,
      JSON.stringify(message),
    );
  });

  it('skips a message older than 2 minutes', async () => {
    const publish = vi.fn();
    await new PosFeedPublisher({ publish } as unknown as Redis).handle(
      payload(new Date(Date.now() - 121_000)),
    );
    expect(publish).not.toHaveBeenCalled();
  });

  it('lets a Redis failure reach the relay for a retry', async () => {
    const publish = vi.fn().mockRejectedValue(new Error('down'));
    await expect(
      new PosFeedPublisher({ publish } as unknown as Redis).handle(
        payload(new Date()),
      ),
    ).rejects.toThrow('down');
  });
});
