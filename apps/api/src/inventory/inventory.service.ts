import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, lt } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { toPage } from '../openapi/pagination.contract.js';
import {
  type LocationStock,
  locationStocks,
  type StockMovement,
  stockMovements,
} from './inventory.schema.js';

export interface StockRow extends LocationStock {
  sku: string;
  productId: string;
  productName: string;
}

export interface MovementRow extends StockMovement {
  sku: string;
  productName: string;
}

/**
 * Reads of stock and ledger. Writes go through `StockLedger` only. SKU and
 * product names come from `CatalogService`, one batch call per page.
 */
@Injectable()
export class InventoryService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
  ) {}

  /**
   * Stock rows of a location, ordered by variant id: the unique index
   * `(location_id, variant_id)` serves both the filter and the order. The
   * cursor is the last `variantId` of the page.
   */
  async listStock(
    locationId: string,
    query: { cursor?: string; limit: number },
  ): Promise<{ items: StockRow[]; nextCursor: string | null }> {
    const rows = await this.db
      .select()
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.locationId, locationId),
          query.cursor ? gt(locationStocks.variantId, query.cursor) : undefined,
        ),
      )
      .orderBy(asc(locationStocks.variantId))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit);
    const page = {
      items,
      nextCursor:
        rows.length > query.limit ? items[items.length - 1].variantId : null,
    };
    const variants = await this.catalog.variantSummaries(
      page.items.map((r) => r.variantId),
    );
    return {
      items: page.items.map((row) => {
        const v = variants.get(row.variantId);
        return {
          ...row,
          sku: v?.sku ?? '',
          productId: v?.productId ?? '',
          productName: v?.productName ?? '',
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  /** The ledger of a location, newest first. */
  async listMovements(
    locationId: string,
    query: { variantId?: string; cursor?: string; limit: number },
  ): Promise<{ items: MovementRow[]; nextCursor: string | null }> {
    const rows = await this.db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.locationId, locationId),
          query.variantId
            ? eq(stockMovements.variantId, query.variantId)
            : undefined,
          query.cursor ? lt(stockMovements.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(stockMovements.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const variants = await this.catalog.variantSummaries(
      page.items.map((r) => r.variantId),
    );
    return {
      items: page.items.map((row) => {
        const v = variants.get(row.variantId);
        return { ...row, sku: v?.sku ?? '', productName: v?.productName ?? '' };
      }),
      nextCursor: page.nextCursor,
    };
  }
}
