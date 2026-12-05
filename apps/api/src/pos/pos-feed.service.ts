import {
  Inject,
  Injectable,
  Logger,
  type MessageEvent,
  type BeforeApplicationShutdown,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Gauge, Counter, Registry } from '@prometheus-io/client';
import type { Redis } from 'ioredis';
import { Observable, Subject, filter } from 'rxjs';
import { AppConfigService } from '../config/app-config.module.js';
import type { OrderStateChangedPayload } from '../orders/order-events.js';
import { createRedisClient } from '../redis/redis.module.js';
import {
  POS_FEED_CHANNEL,
  POS_FEED_MAX_LIFETIME_MS,
  POS_FEED_PING_MS,
  POS_FEED_RETRY_MS,
  toFeedMessage,
} from './pos-feed.js';

/**
 * The server-sent event streams of the counter screens (POS-03). One Redis
 * subscriber connection per process, opened on the first stream and closed on
 * shutdown; messages are routed to the streams of their store.
 */
@Injectable()
export class PosFeed
  implements BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(PosFeed.name);
  private readonly messages = new Subject<OrderStateChangedPayload>();
  /** Fires when the subscriber reconnected: messages may have been lost. */
  private readonly resyncs = new Subject<void>();
  /** Fires on shutdown: open streams end, or the HTTP server never closes. */
  private readonly closing = new Subject<void>();
  private subscriber: Promise<Redis> | undefined;
  private readonly streams: Gauge;
  private readonly sent: Counter;

  constructor(
    private readonly config: AppConfigService,
    @Inject(Registry) registry: Registry,
  ) {
    this.streams = new Gauge({
      name: 'pos_feed_streams',
      help: 'Open POS feed streams of this process',
      registers: [registry],
    });
    this.sent = new Counter({
      name: 'pos_feed_events_total',
      help: 'Order events sent over POS feed streams',
      registers: [registry],
    });
  }

  /**
   * Opens a stream for a store: connects the subscriber if needed (so no
   * event is missed after `ready`), then emits `ready`, an `order` per change
   * of the store, a `ping` every 25 s, and completes after 15 minutes.
   */
  async open(locationId: string): Promise<Observable<MessageEvent>> {
    await this.ensureSubscriber();
    return new Observable<MessageEvent>((out) => {
      this.streams.inc();
      out.next({ type: 'ready', data: {}, retry: POS_FEED_RETRY_MS });
      const sub = this.messages
        .pipe(filter((m) => m.locationId === locationId))
        .subscribe((m) => {
          this.sent.inc();
          out.next({ type: 'order', data: toFeedMessage(m) });
        });
      // A reconnected subscriber may have missed messages: the screen refetches.
      const resync = this.resyncs.subscribe(() =>
        out.next({ type: 'ready', data: {} }),
      );
      const ping = setInterval(
        () => out.next({ type: 'ping', data: {} }),
        POS_FEED_PING_MS,
      );
      const end = setTimeout(() => out.complete(), POS_FEED_MAX_LIFETIME_MS);
      const shutdown = this.closing.subscribe(() => out.complete());
      return () => {
        clearInterval(ping);
        clearTimeout(end);
        sub.unsubscribe();
        resync.unsubscribe();
        shutdown.unsubscribe();
        this.streams.dec();
      };
    });
  }

  /** Delivers a raw Redis message to the streams; bad messages are dropped. */
  dispatch(raw: string): void {
    try {
      const payload = JSON.parse(raw) as OrderStateChangedPayload;
      if (typeof payload.locationId !== 'string') return;
      this.messages.next(payload);
    } catch {
      this.logger.warn('Dropped a malformed POS feed message');
    }
  }

  protected connect(): Redis {
    return createRedisClient(this.config.get('REDIS_URL', { infer: true }));
  }

  private ensureSubscriber(): Promise<Redis> {
    this.subscriber ??= this.subscribe().catch((err: unknown) => {
      // Try again on the next stream.
      this.subscriber = undefined;
      throw err;
    });
    return this.subscriber;
  }

  private async subscribe(): Promise<Redis> {
    const client = this.connect();
    client.on('message', (_channel: string, raw: string) => this.dispatch(raw));
    try {
      await client.subscribe(POS_FEED_CHANNEL);
    } catch (err) {
      client.disconnect();
      throw err;
    }
    // ioredis reconnects and re-subscribes by itself; `ready` after the
    // first subscription means a reconnect.
    client.on('ready', () => {
      this.logger.warn('POS feed subscriber reconnected; streams resync');
      this.resyncs.next();
    });
    return client;
  }

  /** Runs before the HTTP server closes: ends the streams so it can close. */
  beforeApplicationShutdown(): void {
    this.closing.next();
  }

  async onApplicationShutdown(): Promise<void> {
    const pending = this.subscriber;
    this.subscriber = undefined;
    if (!pending) return;
    const client = await pending.catch(() => undefined);
    if (!client || client.status === 'end') return;
    await client.quit().catch(() => client.disconnect());
  }
}
