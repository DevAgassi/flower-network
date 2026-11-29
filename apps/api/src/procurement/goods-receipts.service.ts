import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { StockLedger } from '../inventory/stock-ledger.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import { assertNotFuture, receiptTotal } from './receipt-lines.js';
import {
  type GoodsReceipt,
  type GoodsReceiptItem,
  goodsReceiptItems,
  goodsReceipts,
  type GoodsReceiptStatus,
} from './procurement.schema.js';
import { SuppliersService } from './suppliers.service.js';

export interface ReceiptLineInput {
  variantId: string;
  qty: number;
  unitCost: bigint;
}

export interface NewGoodsReceipt {
  supplierId: string;
  locationId: string;
  supplierDocument?: string;
  receivedAt?: string;
  note?: string;
  items: ReceiptLineInput[];
}

export interface GoodsReceiptChanges {
  supplierId?: string;
  locationId?: string;
  supplierDocument?: string | null;
  receivedAt?: string | null;
  note?: string | null;
  items?: ReceiptLineInput[];
}

export interface ReceiptItemView extends GoodsReceiptItem {
  sku: string;
  productName: string;
}

export interface ReceiptView {
  receipt: GoodsReceipt;
  supplierName: string;
  items: ReceiptItemView[];
}

export interface ReceiptSummaryView {
  receipt: GoodsReceipt;
  supplierName: string;
  itemCount: number;
}

/**
 * Goods receipts: a draft is edited, then posted once. Posting writes stock
 * movements and batches through `StockLedger` in the same transaction that
 * marks the receipt `posted`. Every change takes the receipt row lock, so
 * edits, cancellation and posting never interleave.
 */
@Injectable()
export class GoodsReceiptsService implements OnModuleInit {
  private readonly logger = new Logger(GoodsReceiptsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly ledger: StockLedger,
    private readonly suppliers: SuppliersService,
    private readonly locations: LocationsService,
    private readonly catalog: CatalogService,
    private readonly moneySources: MoneySourceRegistry,
  ) {}

  onModuleInit(): void {
    // Receipts carry unit costs and totals: any receipt locks the currency.
    this.moneySources.register('procurement', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(goodsReceipts)
        .limit(1);
      return rows.length > 0;
    });
  }

  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      status?: GoodsReceiptStatus;
      locationId?: string;
      supplierId?: string;
    },
  ): Promise<{ items: ReceiptSummaryView[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(goodsReceipts)
      .where(
        and(
          query.status ? eq(goodsReceipts.status, query.status) : undefined,
          query.locationId
            ? eq(goodsReceipts.locationId, query.locationId)
            : undefined,
          scope === 'all'
            ? undefined
            : inArray(goodsReceipts.locationId, [...scope]),
          query.supplierId
            ? eq(goodsReceipts.supplierId, query.supplierId)
            : undefined,
          query.cursor ? lt(goodsReceipts.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(goodsReceipts.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const ids = page.items.map((r) => r.id);
    const counts = ids.length
      ? await this.db
          .select({
            receiptId: goodsReceiptItems.receiptId,
            count: sql<number>`count(*)::int`,
          })
          .from(goodsReceiptItems)
          .where(inArray(goodsReceiptItems.receiptId, ids))
          .groupBy(goodsReceiptItems.receiptId)
      : [];
    const countOf = new Map(counts.map((c) => [c.receiptId, c.count]));
    const names = await this.suppliers.names([
      ...new Set(page.items.map((r) => r.supplierId)),
    ]);
    return {
      items: page.items.map((receipt) => ({
        receipt,
        supplierName: names.get(receipt.supplierId) ?? '',
        itemCount: countOf.get(receipt.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<ReceiptView> {
    const [receipt] = await this.db
      .select()
      .from(goodsReceipts)
      .where(eq(goodsReceipts.id, id));
    if (!receipt) throw new NotFoundException('Goods receipt not found');
    assertLocationAccess(user, receipt.locationId);
    return this.view(this.db, receipt);
  }

  async create(
    user: AuthenticatedUser,
    input: NewGoodsReceipt,
  ): Promise<ReceiptView> {
    assertLocationAccess(user, input.locationId);
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : null;
    await this.validate({
      supplierId: input.supplierId,
      locationId: input.locationId,
      receivedAt,
      lines: input.items,
    });
    const receipt = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(goodsReceipts)
        .values({
          locationId: input.locationId,
          supplierId: input.supplierId,
          supplierDocument: input.supplierDocument ?? null,
          receivedAt,
          note: input.note ?? null,
          totalCost: receiptTotal(input.items),
          createdBy: user.id,
        })
        .returning();
      await insertItems(tx, row.id, input.items);
      return row;
    });
    this.logger.log(
      `Goods receipt ${receipt.id} (GR-${receipt.number}) drafted`,
    );
    return this.view(this.db, receipt);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    changes: GoodsReceiptChanges,
  ): Promise<ReceiptView> {
    const receipt = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status !== 'draft') {
        throw new ConflictException(
          `Goods receipt is ${current.status}, only a draft can be changed`,
        );
      }
      const next = {
        supplierId: changes.supplierId ?? current.supplierId,
        locationId: changes.locationId ?? current.locationId,
        receivedAt:
          changes.receivedAt === undefined
            ? current.receivedAt
            : changes.receivedAt === null
              ? null
              : new Date(changes.receivedAt),
      };
      if (next.locationId !== current.locationId) {
        assertLocationAccess(user, next.locationId);
      }
      const lines = changes.items ?? (await loadItems(tx, id));
      await this.validate({ ...next, lines }, tx);
      if (changes.items) {
        await tx
          .delete(goodsReceiptItems)
          .where(eq(goodsReceiptItems.receiptId, id));
        await insertItems(tx, id, changes.items);
      }
      const [row] = await tx
        .update(goodsReceipts)
        .set({
          supplierId: next.supplierId,
          locationId: next.locationId,
          receivedAt: next.receivedAt,
          supplierDocument:
            changes.supplierDocument === undefined
              ? undefined
              : changes.supplierDocument,
          note: changes.note === undefined ? undefined : changes.note,
          totalCost: receiptTotal(lines),
        })
        .where(eq(goodsReceipts.id, id))
        .returning();
      return row;
    });
    this.logger.log(`Goods receipt ${id} changed`);
    return this.view(this.db, receipt);
  }

  /**
   * Posts a draft. Idempotent: a posted receipt is returned as it is and
   * nothing is written; a cancelled one is `409`.
   */
  async post(user: AuthenticatedUser, id: string): Promise<ReceiptView> {
    const { receipt, posted } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted')
        return { receipt: current, posted: false };
      if (current.status === 'cancelled') {
        throw new ConflictException('Goods receipt is cancelled');
      }
      const lines = await loadItems(tx, id);
      const now = new Date();
      await this.validate(
        {
          supplierId: current.supplierId,
          locationId: current.locationId,
          receivedAt: current.receivedAt,
          lines,
        },
        tx,
      );
      const receivedAt = current.receivedAt ?? now;
      const movements = await this.ledger.applyMovements(
        tx,
        { type: 'goods_receipt', id },
        user.id,
        lines.map((line) => ({
          locationId: current.locationId,
          variantId: line.variantId,
          type: 'receipt' as const,
          qty: line.qty,
          batch: { unitCost: line.unitCost, receivedAt },
        })),
      );
      for (const [i, line] of lines.entries()) {
        await tx
          .update(goodsReceiptItems)
          .set({ movementId: movements[i].id })
          .where(eq(goodsReceiptItems.id, line.id));
      }
      const [row] = await tx
        .update(goodsReceipts)
        .set({
          status: 'posted',
          postedAt: now,
          postedBy: user.id,
          receivedAt,
        })
        .where(eq(goodsReceipts.id, id))
        .returning();
      return { receipt: row, posted: true };
    });
    if (posted) {
      this.logger.log(`Goods receipt ${id} (GR-${receipt.number}) posted`);
    }
    return this.view(this.db, receipt);
  }

  /** Cancels a draft; cancelling a cancelled receipt is a no-op, a posted one `409`. */
  async cancel(user: AuthenticatedUser, id: string): Promise<ReceiptView> {
    const receipt = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') {
        throw new ConflictException(
          'A posted goods receipt cannot be cancelled',
        );
      }
      if (current.status === 'cancelled') return current;
      const [row] = await tx
        .update(goodsReceipts)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(eq(goodsReceipts.id, id))
        .returning();
      this.logger.log(`Goods receipt ${id} cancelled`);
      return row;
    });
    return this.view(this.db, receipt);
  }

  /** Locks the receipt row `FOR UPDATE`; `404` when it does not exist. */
  private async lock(tx: Transaction, id: string): Promise<GoodsReceipt> {
    const [row] = await tx
      .select()
      .from(goodsReceipts)
      .where(eq(goodsReceipts.id, id))
      .for('update');
    if (!row) throw new NotFoundException('Goods receipt not found');
    return row;
  }

  /**
   * What must hold at every save and again at posting; all `400`. Inside a
   * transaction pass `tx`: the checks then run on the connection that holds
   * the receipt lock instead of taking a second one from the pool, which
   * could starve the pool under parallel postings.
   */
  private async validate(
    input: {
      supplierId: string;
      locationId: string;
      receivedAt: Date | null;
      lines: readonly { variantId: string }[];
    },
    db: Database | Transaction = this.db,
  ): Promise<void> {
    assertNotFuture(input.receivedAt);
    await this.suppliers.assertActive(input.supplierId, db);
    await this.locations.assertActive([input.locationId], db);
    await this.catalog.assertStockable(
      input.lines.map((l) => l.variantId),
      db,
    );
  }

  private async view(
    db: Database | Transaction,
    receipt: GoodsReceipt,
  ): Promise<ReceiptView> {
    const items = await loadItems(db, receipt.id);
    const [summaries, names] = await Promise.all([
      this.catalog.variantSummaries(items.map((i) => i.variantId)),
      this.suppliers.names([receipt.supplierId]),
    ]);
    return {
      receipt,
      supplierName: names.get(receipt.supplierId) ?? '',
      items: items.map((item) => ({
        ...item,
        sku: summaries.get(item.variantId)?.sku ?? '',
        productName: summaries.get(item.variantId)?.productName ?? '',
      })),
    };
  }
}

function loadItems(
  db: Database | Transaction,
  receiptId: string,
): Promise<GoodsReceiptItem[]> {
  return db
    .select()
    .from(goodsReceiptItems)
    .where(eq(goodsReceiptItems.receiptId, receiptId))
    .orderBy(goodsReceiptItems.position);
}

async function insertItems(
  tx: Transaction,
  receiptId: string,
  lines: readonly ReceiptLineInput[],
): Promise<void> {
  await tx.insert(goodsReceiptItems).values(
    lines.map((line, position) => ({
      receiptId,
      position,
      variantId: line.variantId,
      qty: line.qty,
      unitCost: line.unitCost,
    })),
  );
}
