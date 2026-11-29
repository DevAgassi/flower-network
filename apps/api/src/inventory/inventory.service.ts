import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { toPage } from '../openapi/pagination.contract.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import {
  type LocationStock,
  locationStocks,
  type StockMovement,
  stockBatches,
  stockMovements,
  type StockSourceType,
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

export interface BatchRow {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  receivedAt: Date;
  qtyReceived: number;
  qtyRemaining: number;
  unitCost: bigint;
  sourceType: StockSourceType;
  sourceId: string;
}

/**
 * Reads of stock and ledger. Writes go through `StockLedger` only. SKU and
 * product names come from `CatalogService`, one batch call per page.
 */
@Injectable()
export class InventoryService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly moneySources: MoneySourceRegistry,
  ) {}

  onModuleInit(): void {
    // Stock batches carry unit costs: any batch locks the currency.
    this.moneySources.register('inventory', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(stockBatches)
        .limit(1);
      return rows.length > 0;
    });
  }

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

  /**
   * Open batches (`qty_remaining > 0`) of a location in FIFO order,
   * `received_at, id`. The cursor is the last batch id; its position is
   * looked up without a quantity filter, so a batch closed between pages
   * still works as a cursor.
   */
  async listBatches(
    locationId: string,
    query: { variantId?: string; cursor?: string; limit: number },
  ): Promise<{ items: BatchRow[]; nextCursor: string | null }> {
    const rows = await this.db
      .select({
        id: stockBatches.id,
        variantId: stockBatches.variantId,
        receivedAt: stockBatches.receivedAt,
        qtyReceived: stockBatches.qtyReceived,
        qtyRemaining: stockBatches.qtyRemaining,
        unitCost: stockBatches.unitCost,
        sourceType: stockMovements.sourceType,
        sourceId: stockMovements.sourceId,
      })
      .from(stockBatches)
      .innerJoin(stockMovements, eq(stockMovements.id, stockBatches.movementId))
      .where(
        and(
          eq(stockBatches.locationId, locationId),
          gt(stockBatches.qtyRemaining, 0),
          query.variantId
            ? eq(stockBatches.variantId, query.variantId)
            : undefined,
          query.cursor
            ? sql`(${stockBatches.receivedAt}, ${stockBatches.id}) > (select b.received_at, b.id from ${stockBatches} b where b.id = ${query.cursor})`
            : undefined,
        ),
      )
      .orderBy(asc(stockBatches.receivedAt), asc(stockBatches.id))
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
