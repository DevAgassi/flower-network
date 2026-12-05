import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import type { Redis } from 'ioredis';
import { ORDER_STATE_CHANGED_TOPIC } from '../orders/order-events.js';
import type { OrderStateChangedPayload } from '../orders/order-events.js';
import { REDIS } from '../redis/redis.module.js';
import { POS_FEED_CHANNEL, POS_FEED_MAX_AGE_MS } from './pos-feed.js';

/** Permanent: the outbox inbox is keyed by it. */
const FEED_CONSUMER = 'pos-feed';

/**
 * Fans order state changes out to every API process (POS-03): the outbox
 * handler (which may run in the worker) publishes to Redis, each process
 * routes the message to the streams of its store. A hint only, so no inbox
 * writes: a repeat costs one refetch on the screen.
 */
@Injectable()
export class PosFeedPublisher {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  @OnOutboxMessage(ORDER_STATE_CHANGED_TOPIC, { consumer: FEED_CONSUMER })
  async handle(payload: OrderStateChangedPayload): Promise<void> {
    const age = Date.now() - new Date(payload.occurredAt).getTime();
    // A backlog after downtime: the screens refetch on reconnect anyway.
    if (age > POS_FEED_MAX_AGE_MS) return;
    await this.redis.publish(POS_FEED_CHANNEL, JSON.stringify(payload));
  }
}
