import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { CatalogModule } from '../catalog/catalog.module.js';
import { AppConfigModule } from '../config/app-config.module.js';
import {
  createPool,
  DATABASE,
  type Database,
} from '../database/database.module.js';
import { SessionStore } from '../identity/session.store.js';
import { UsersService } from '../identity/users.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { ProcurementModule } from '../procurement/procurement.module.js';
import { RedisModule } from '../redis/redis.module.js';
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
        SeedDatabaseModule.forUrl(url),
        LocationsModule,
        CatalogModule,
        InventoryModule,
        ProcurementModule,
        SettingsModule,
      ],
      providers: [UsersService, SessionStore],
    };
  }
}
