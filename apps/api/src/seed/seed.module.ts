import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { Registry } from '@prometheus-io/client';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { FulfillmentModule } from '../fulfillment/fulfillment.module.js';
import { AppConfigModule } from '../config/app-config.module.js';
import { ContentModule } from '../content/content.module.js';
import {
  createPool,
  DATABASE,
  type Database,
} from '../database/database.module.js';
import { SessionStore } from '../identity/session.store.js';
import { UsersService } from '../identity/users.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { FISCAL_DOCUMENT_RECORDED_TOPIC } from '../fiscal/fiscal-provider.js';
import { NOTIFICATIONS_REQUESTED_TOPIC } from '../notifications/notification-channel.js';
import {
  ORDER_SALE_POSTED_TOPIC,
  ORDER_STATE_CHANGED_TOPIC,
} from '../orders/order-events.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { PosModule } from '../pos/pos.module.js';
import { ProcurementModule } from '../procurement/procurement.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { SettingsModule } from '../settings/settings.module.js';

const SEED_POOL = Symbol('SEED_POOL');
/** The seed writes in sequence; a few connections are plenty. */
const POOL_SIZE = 4;

/** Provides `DATABASE` over the chosen database and ends its pool on shutdown. */
@Global()
@Module({})
class SeedDatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(SEED_POOL) private readonly pool: pg.Pool) {}

  static forUrl(url: string): DynamicModule {
    return {
      module: SeedDatabaseModule,
      providers: [
        { provide: SEED_POOL, useFactory: () => createPool(url, POOL_SIZE) },
        {
          provide: DATABASE,
          inject: [SEED_POOL],
          useFactory: (pool: pg.Pool): Database => drizzle({ client: pool }),
        },
      ],
      exports: [DATABASE],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Topics of the messages the seed discards: a simulated history must not send
 * mail or push to the live POS feed. The order step that queues a mail has its
 * notification rows written as sent (`backdateOrderStep`), which is what the
 * history would show. Fiscal documents are registered by the seed itself, one
 * store at a time (`registerShiftDocuments`), so their wake-up is not needed.
 * `orders.sale-posted` is discarded too: the real-time sales rollup is rebuilt
 * from the finished documents at the end of the seed (`RealtimeSales`).
 */
const DISCARDED_TOPICS: ReadonlySet<string> = new Set([
  ORDER_STATE_CHANGED_TOPIC,
  ORDER_SALE_POSTED_TOPIC,
  NOTIFICATIONS_REQUESTED_TOPIC,
  FISCAL_DOCUMENT_RECORDED_TOPIC,
]);

/**
 * The seed has no outbox, but business modules inject `Outbox` (it is global
 * in the API). Online orders add `orders.state-changed` and notification
 * messages: those two topics are discarded. Any other topic (the photo delete
 * path, which the seed never takes) means an unexpected caller, so `add`
 * throws.
 */
@Global()
@Module({
  providers: [
    {
      provide: Outbox,
      useValue: {
        add: (_tx: unknown, message: { topic: string }) => {
          if (DISCARDED_TOPICS.has(message.topic)) return Promise.resolve();
          throw new Error(
            `The seed has no outbox (topic ${message.topic} was added)`,
          );
        },
        notify: () => undefined,
      },
    },
  ],
  exports: [Outbox],
})
class SeedOutboxModule {}

/**
 * Payments and notifications register Prometheus counters on the global
 * `Registry`. The seed serves no metrics: a bare registry takes them.
 */
@Global()
@Module({
  providers: [{ provide: Registry, useFactory: () => new Registry() }],
  exports: [Registry],
})
class SeedMetricsModule {}

/**
 * Only what the seed needs, over any database: the business modules and
 * their services, without HTTP, the outbox, schedules or the global auth
 * guard (`DatabaseModule` is left out on purpose: it connects to
 * `DATABASE_URL`).
 */
@Module({})
export class SeedModule {
  static forDatabase(url: string): DynamicModule {
    return {
      module: SeedModule,
      imports: [
        AppConfigModule,
        RedisModule,
        StorageModule,
        SeedDatabaseModule.forUrl(url),
        SeedOutboxModule,
        SeedMetricsModule,
        LocationsModule,
        FulfillmentModule,
        CatalogModule,
        InventoryModule,
        ProcurementModule,
        PricingModule,
        ContentModule,
        CartModule,
        OrdersModule,
        PaymentsModule,
        PosModule,
        SettingsModule,
        AnalyticsModule,
      ],
      providers: [UsersService, SessionStore],
    };
  }
}
