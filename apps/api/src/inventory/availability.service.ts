import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  computeAvailability,
  type StockQuantities,
  selectAvailableVariantIds,
} from './availability.js';
import { locationStocks } from './inventory.schema.js';

/**
 * How many pieces of a variant a location can sell now. The one place that
 * knows the `made_to_order` rule (storefront now; cart and reservations later).
 */
@Injectable()
export class AvailabilityService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
  ) {}

  /** Every requested (variant, location) pair is present; quantities are ≥ 0. */
  async available(
    variantIds: readonly string[],
    locationIds: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<Map<string, Map<string, number>>> {
    const variants = [...new Set(variantIds)];
    const locations = [...new Set(locationIds)];
    const recipes = await this.catalog.kitRecipes(variants, db);

    const toRead = new Set<string>();
    for (const id of variants) {
      const recipe = recipes.get(id);
      if (!recipe) continue;
      if (recipe.kitType === 'made_to_order') {
        for (const c of recipe.components) toRead.add(c.variantId);
      } else {
        toRead.add(id);
      }
    }

    const stock = new Map<string, Map<string, StockQuantities>>();
    if (toRead.size && locations.length) {
      const rows = await db
        .select({
          locationId: locationStocks.locationId,
          variantId: locationStocks.variantId,
          physicalQty: locationStocks.physicalQty,
          reservedQty: locationStocks.reservedQty,
        })
        .from(locationStocks)
        .where(
          and(
            inArray(locationStocks.variantId, [...toRead]),
            inArray(locationStocks.locationId, locations),
          ),
        );
      for (const r of rows) {
        let byVariant = stock.get(r.locationId);
        if (!byVariant) stock.set(r.locationId, (byVariant = new Map()));
        byVariant.set(r.variantId, r);
      }
    }
    return computeAvailability(variants, locations, recipes, stock);
  }

  /**
   * Every variant the location can sell now (availability > 0, INV-07 rules):
   * shelf variants with free pieces plus `made_to_order` kits its components
   * cover. One query on the location's rows plus the kit recipes.
   */
  async availableVariantIds(
    locationId: string,
    db: Database | Transaction = this.db,
  ): Promise<string[]> {
    const rows = await db
      .select({
        variantId: locationStocks.variantId,
        physicalQty: locationStocks.physicalQty,
        reservedQty: locationStocks.reservedQty,
      })
      .from(locationStocks)
      .where(
        and(
          eq(locationStocks.locationId, locationId),
          sql`${locationStocks.physicalQty} - ${locationStocks.reservedQty} > 0`,
        ),
      );
    const stock = new Map<string, StockQuantities>(
      rows.map((r) => [r.variantId, r]),
    );
    const kitIds = await this.catalog.madeToOrderKitsUsing(
      [...stock.keys()],
      db,
    );
    const recipes = await this.catalog.kitRecipes(
      [...stock.keys(), ...kitIds],
      db,
    );
    return selectAvailableVariantIds(locationId, stock, recipes, kitIds);
  }
}
