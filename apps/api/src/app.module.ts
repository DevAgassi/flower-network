import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { CartModule } from './cart/cart.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { AppConfigModule } from './config/app-config.module.js';
import { ContentModule } from './content/content.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { DatabaseModule } from './database/database.module.js';
import { FiscalModule } from './fiscal/fiscal.module.js';
import { GeocodingModule } from './geocoding/geocoding.module.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { MonitoringModule } from './monitoring/monitoring.module.js';
import {
  NOTIFICATION_RETRY_BACKOFF,
  NOTIFICATIONS_REQUESTED_TOPIC,
} from './notifications/notification-channel.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PosModule } from './pos/pos.module.js';
import { AppOutboxModule } from './outbox/outbox.module.js';
import { PricingModule } from './pricing/pricing.module.js';
import { ProcurementModule } from './procurement/procurement.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { StorefrontModule } from './storefront/storefront.module.js';

@Module({
  imports: [
    AppConfigModule,
    ObservabilityModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    ScheduleModule.forRoot(),
    AppOutboxModule.register({
      topicBackoff: {
        [NOTIFICATIONS_REQUESTED_TOPIC]: NOTIFICATION_RETRY_BACKOFF,
      },
    }),
    HealthModule,
    MonitoringModule,
    RateLimitModule,
    IdentityModule,
    LocationsModule,
    CatalogModule,
    ContentModule,
    StorefrontModule,
    InventoryModule,
    ProcurementModule,
    PricingModule,
    CartModule,
    OrdersModule,
    PaymentsModule,
    PosModule,
    FiscalModule,
    GeocodingModule,
    NotificationsModule,
    SettingsModule,
    CustomersModule,
    AnalyticsModule,
  ],
  providers: [
    // Validates every parameter declared with a zod schema, e.g.
    // `@Body({ schema: createOrderSchema })`; invalid input → 400.
    { provide: APP_PIPE, useValue: new StandardSchemaValidationPipe() },
  ],
})
export class AppModule {}
