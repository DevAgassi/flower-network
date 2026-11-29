import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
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
import { LocationsService } from '../locations/locations.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import {
  assemblyLedgerLines,
  type RecipeComponent,
  sharesCost,
} from './assembly-lines.js';
import { loadCreatedBatches, loadShares } from './batch-shares.js';
import type { BatchShare } from './batch-plan.js';
import {
  type Assembly,
  type AssemblyComponent,
  assemblyComponents,
  type AssemblyItem,
  assemblyItems,
  assemblies,
  type AssemblyStatus,
} from './inventory.schema.js';
import { StockLedger } from './stock-ledger.service.js';

export interface AssemblyLineInput {
  variantId: string;
  qty: number;
}

export interface NewAssembly {
  locationId: string;
  note?: string;
  items: AssemblyLineInput[];
}

export interface AssemblyChanges {
  locationId?: string;
  note?: string | null;
  items?: AssemblyLineInput[];
}

export interface AssemblyComponentView {
  variantId: string;
  sku: string;
  productName: string;
  qtyPerKit: number;
  qty: number;
  movementId: string | null;
  cost: bigint | null;
  /** Consumed shares; empty until posted. */
  batches: BatchShare[];
}

export interface AssemblyItemView extends AssemblyItem {
  sku: string;
  productName: string;
  /** The produced batch; null until posted. */
  batchId: string | null;
  components: AssemblyComponentView[];
}

export interface AssemblyView {
  assembly: Assembly;
  items: AssemblyItemView[];
}

export interface AssemblySummaryView {
  assembly: Assembly;
  itemCount: number;
}

/**
 * Bouquet assembly: a draft is edited, then posted once. Posting writes
 * `assembly_consume` and `assembly_produce` movements through `StockLedger`
 * in the same transaction that marks the document `posted`. Every change
 * takes the assembly row lock, so edits, cancellation and posting never
 * interleave.
 */
@Injectable()
export class AssembliesService {
  private readonly logger = new Logger(AssembliesService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly ledger: StockLedger,
    private readonly locations: LocationsService,
    private readonly catalog: CatalogService,
  ) {}

  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      status?: AssemblyStatus;
      locationId?: string;
    },
  ): Promise<{ items: AssemblySummaryView[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(assemblies)
      .where(
        and(
          query.status ? eq(assemblies.status, query.status) : undefined,
          query.locationId
            ? eq(assemblies.locationId, query.locationId)
            : undefined,
          scope === 'all'
            ? undefined
            : inArray(assemblies.locationId, [...scope]),
          query.cursor ? lt(assemblies.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(assemblies.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const ids = page.items.map((r) => r.id);
    const counts = ids.length
      ? await this.db
          .select({
            assemblyId: assemblyItems.assemblyId,
            count: sql<number>`count(*)::int`,
          })
          .from(assemblyItems)
          .where(inArray(assemblyItems.assemblyId, ids))
          .groupBy(assemblyItems.assemblyId)
      : [];
    const countOf = new Map(counts.map((c) => [c.assemblyId, c.count]));
    return {
      items: page.items.map((assembly) => ({
        assembly,
        itemCount: countOf.get(assembly.id) ?? 0,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<AssemblyView> {
    const [assembly] = await this.db
      .select()
      .from(assemblies)
      .where(eq(assemblies.id, id));
    if (!assembly) throw new NotFoundException('Assembly not found');
    assertLocationAccess(user, assembly.locationId);
    return this.view(this.db, assembly);
  }

  async create(
    user: AuthenticatedUser,
    input: NewAssembly,
  ): Promise<AssemblyView> {
    assertLocationAccess(user, input.locationId);
    await this.validate(
      input.locationId,
      input.items.map((i) => i.variantId),
    );
    const assembly = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(assemblies)
        .values({
          locationId: input.locationId,
          note: input.note ?? null,
          createdBy: user.id,
        })
        .returning();
      await insertItems(tx, row.id, input.items);
      return row;
    });
    this.logger.log(`Assembly ${assembly.id} (AS-${assembly.number}) drafted`);
    return this.view(this.db, assembly);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    changes: AssemblyChanges,
  ): Promise<AssemblyView> {
    const assembly = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status !== 'draft') {
        throw new ConflictException(
          `Assembly is ${current.status}, only a draft can be changed`,
        );
      }
      const next = {
        locationId: changes.locationId ?? current.locationId,
        note: changes.note === undefined ? current.note : changes.note,
      };
      if (next.locationId !== current.locationId) {
        assertLocationAccess(user, next.locationId);
      }
      const lines = changes.items ?? (await loadItems(tx, id));
      await this.validate(
        next.locationId,
        lines.map((l) => l.variantId),
        tx,
      );
      if (changes.items) {
        await tx.delete(assemblyItems).where(eq(assemblyItems.assemblyId, id));
        await insertItems(tx, id, changes.items);
      }
      const [row] = await tx
        .update(assemblies)
        .set({ locationId: next.locationId, note: next.note })
        .where(eq(assemblies.id, id))
        .returning();
      return row;
    });
    this.logger.log(`Assembly ${id} changed`);
    return this.view(this.db, assembly);
  }

  /**
   * Posts a draft. Idempotent: a posted assembly is returned as it is and
   * nothing is written; a cancelled one is `409`. The recipes are read at
   * posting and kept in `assembly_components`.
   */
  async post(user: AuthenticatedUser, id: string): Promise<AssemblyView> {
    const { assembly, posted } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') {
        return { assembly: current, posted: false };
      }
      if (current.status === 'cancelled') {
        throw new ConflictException('Assembly is cancelled');
      }
      const items = await loadItems(tx, id);
      const kitIds = items.map((i) => i.variantId);
      await this.validate(current.locationId, kitIds, tx);

      const found = await this.catalog.kitRecipes(kitIds, tx);
      // The recipe is read in a second statement: a kit switched to another
      // type in between is the same `400` as one caught by `validate`.
      const changed = kitIds.filter((kitId) => {
        const r = found.get(kitId);
        return r?.kitType !== 'stocked' || !r.components.length;
      });
      if (changed.length) {
        throw new BadRequestException(
          `Variants that cannot be assembled (unknown, deleted, not sellable or not a stocked kit): ${changed.join(', ')}`,
        );
      }
      const recipes = new Map<string, RecipeComponent[]>(
        [...found].map(([kitId, r]) => [kitId, r.components]),
      );
      const { lines, layout } = assemblyLedgerLines(
        current.locationId,
        items,
        recipes,
      );
      const applied = await this.ledger.applyMovements(
        tx,
        { type: 'assembly', id },
        user.id,
        lines,
      );

      const itemCosts: bigint[] = [];
      for (const [i, item] of items.entries()) {
        const { components, produce } = layout[i];
        const recipe = recipes.get(item.variantId) ?? [];
        let itemCost = 0n;
        const rows = components.map((lineIndex, j) => {
          const movement = applied[lineIndex];
          const cost = sharesCost(movement.batches);
          itemCost += cost;
          return {
            assemblyItemId: item.id,
            position: j,
            variantId: movement.variantId,
            qtyPerKit: recipe[j].qty,
            qty: -movement.qty,
            movementId: movement.id,
            cost,
          };
        });
        await tx.insert(assemblyComponents).values(rows);
        const produced = applied[produce];
        await tx
          .update(assemblyItems)
          .set({
            movementId: produced.id,
            unitCost: produced.batches[0].unitCost,
            cost: itemCost,
          })
          .where(eq(assemblyItems.id, item.id));
        itemCosts.push(itemCost);
      }
      const [row] = await tx
        .update(assemblies)
        .set({
          status: 'posted',
          postedAt: new Date(),
          postedBy: user.id,
          totalCost: itemCosts.reduce((sum, c) => sum + c, 0n),
        })
        .where(eq(assemblies.id, id))
        .returning();
      return { assembly: row, posted: true };
    });
    if (posted) {
      this.logger.log(`Assembly ${id} (AS-${assembly.number}) posted`);
    }
    return this.view(this.db, assembly);
  }

  /** Cancels a draft; cancelling a cancelled assembly is a no-op, a posted one `409`. */
  async cancel(user: AuthenticatedUser, id: string): Promise<AssemblyView> {
    const { assembly, cancelled } = await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, id);
      assertLocationAccess(user, current.locationId);
      if (current.status === 'posted') {
        throw new ConflictException('A posted assembly cannot be cancelled');
      }
      if (current.status === 'cancelled') {
        return { assembly: current, cancelled: false };
      }
      const [row] = await tx
        .update(assemblies)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(eq(assemblies.id, id))
        .returning();
      return { assembly: row, cancelled: true };
    });
    if (cancelled) this.logger.log(`Assembly ${id} cancelled`);
    return this.view(this.db, assembly);
  }

  /** Locks the assembly row `FOR UPDATE`; `404` when it does not exist. */
  private async lock(tx: Transaction, id: string): Promise<Assembly> {
    const [row] = await tx
      .select()
      .from(assemblies)
      .where(eq(assemblies.id, id))
      .for('update');
    if (!row) throw new NotFoundException('Assembly not found');
    return row;
  }

  /**
   * What must hold at every save and again at posting; all `400`. Inside a
   * transaction pass `tx` so the checks run on the connection that holds the
   * lock. Stock is not checked: the ledger answers `409` at posting.
   */
  private async validate(
    locationId: string,
    kitIds: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<void> {
    await this.locations.assertActive([locationId], db);
    await this.catalog.assertAssemblable(kitIds, db);
  }

  private async view(
    db: Database | Transaction,
    assembly: Assembly,
  ): Promise<AssemblyView> {
    const items = await loadItems(db, assembly.id);
    const posted = assembly.status === 'posted';
    const itemIds = items.map((i) => i.id);
    const stored =
      posted && itemIds.length
        ? await db
            .select()
            .from(assemblyComponents)
            .where(inArray(assemblyComponents.assemblyItemId, itemIds))
            .orderBy(assemblyComponents.position)
        : [];
    const recipes = posted
      ? new Map<string, { components: RecipeComponent[] }>()
      : await this.catalog.kitRecipes(
          items.map((i) => i.variantId),
          db,
        );
    const previews = (item: AssemblyItem) =>
      (recipes.get(item.variantId)?.components ?? []).map((c) => ({
        variantId: c.variantId,
        qtyPerKit: c.qty,
        qty: c.qty * item.qty,
      }));

    const variantIds = [
      ...items.map((i) => i.variantId),
      ...stored.map((c) => c.variantId),
      ...items.flatMap((i) => previews(i).map((c) => c.variantId)),
    ];
    const produceIds = items.flatMap((i) =>
      i.movementId ? [i.movementId] : [],
    );
    const [summaries, shares, produced] = await Promise.all([
      this.catalog.variantSummaries([...new Set(variantIds)], db),
      loadShares(
        db,
        stored.map((c) => c.movementId),
      ),
      loadCreatedBatches(db, produceIds),
    ]);
    const name = (variantId: string) => ({
      sku: summaries.get(variantId)?.sku ?? '',
      productName: summaries.get(variantId)?.productName ?? '',
    });
    const storedOf = (item: AssemblyItem): AssemblyComponent[] =>
      stored.filter((c) => c.assemblyItemId === item.id);
    return {
      assembly,
      items: items.map((item) => ({
        ...item,
        ...name(item.variantId),
        batchId: item.movementId
          ? (produced.get(item.movementId)?.[0]?.batchId ?? null)
          : null,
        components: posted
          ? storedOf(item).map((c) => ({
              variantId: c.variantId,
              ...name(c.variantId),
              qtyPerKit: c.qtyPerKit,
              qty: c.qty,
              movementId: c.movementId,
              cost: c.cost,
              batches: shares.get(c.movementId) ?? [],
            }))
          : previews(item).map((c) => ({
              ...c,
              ...name(c.variantId),
              movementId: null,
              cost: null,
              batches: [],
            })),
      })),
    };
  }
}

function loadItems(
  db: Database | Transaction,
  assemblyId: string,
): Promise<AssemblyItem[]> {
  return db
    .select()
    .from(assemblyItems)
    .where(eq(assemblyItems.assemblyId, assemblyId))
    .orderBy(assemblyItems.position);
}

async function insertItems(
  tx: Transaction,
  assemblyId: string,
  lines: readonly AssemblyLineInput[],
): Promise<void> {
  await tx.insert(assemblyItems).values(
    lines.map((line, position) => ({
      assemblyId,
      position,
      variantId: line.variantId,
      qty: line.qty,
    })),
  );
}
