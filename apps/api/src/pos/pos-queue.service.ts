import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DATABASE, type Database } from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import {
  type PosQueueOrder,
  OrdersService,
  type PosQueueState,
} from '../orders/orders.service.js';

/** The order queue of a store's counter (POS-03). */
@Injectable()
export class PosQueue {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly orders: OrdersService,
    private readonly locations: LocationsService,
  ) {}

  /** `403` without access to the store, `404` unless an active store. */
  async assertStore(
    user: AuthenticatedUser,
    locationId: string,
  ): Promise<void> {
    assertLocationAccess(user, locationId);
    if (!(await this.locations.isActiveStore(locationId))) {
      throw new NotFoundException('Store not found');
    }
  }

  /** Online orders to work on at the counter, oldest first. */
  async list(
    user: AuthenticatedUser,
    locationId: string,
    query: {
      state?: PosQueueState;
      limit: number;
      cursor?: string;
    },
  ): Promise<{ items: PosQueueOrder[]; nextCursor: string | null }> {
    await this.assertStore(user, locationId);
    return this.orders.posQueue(this.db, {
      locationId,
      states: query.state ? [query.state] : undefined,
      limit: query.limit,
      cursor: query.cursor,
    });
  }
}
