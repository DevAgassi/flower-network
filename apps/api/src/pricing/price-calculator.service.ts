import { Injectable } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service.js';
import type { Database, Transaction } from '../database/database.module.js';
import {
  type AdjustmentInput,
  calculatePrice,
  type PriceBreakdown,
  type PricedLine,
} from './price-calculation.js';

/** A line as the cart or the order holds it, before its price is known. */
export interface QuoteLine {
  key: string;
  variantId: string;
  qty: number;
}

export interface QuoteInput {
  lines: readonly QuoteLine[];
  adjustments?: readonly AdjustmentInput[];
}

export interface Quote<
  V extends string | null = string,
> extends PriceBreakdown<V> {
  /** Keys of lines whose variant has no selling price (or is deleted): left out of every total. */
  unpriced: string[];
}

/**
 * The only service that computes sums (docs/modules/pricing/calculator.md): `cart`
 * calls it to show a total, `orders` (`OrderUpdater`) to fix one. Prices come
 * from the catalog; adjustments (promotions, delivery cost, manual) are given
 * by the caller.
 */
@Injectable()
export class PriceCalculator {
  constructor(private readonly catalog: CatalogService) {}

  /**
   * Reads the current prices (in `db`, the caller's transaction if given) and
   * computes the totals. A line without a price is reported in `unpriced`;
   * an adjustment targeting such a line is a caller bug and throws.
   */
  async quote(input: QuoteInput, db?: Database | Transaction): Promise<Quote> {
    const unitPrices = await this.catalog.sellingPrices(
      input.lines.map((l) => l.variantId),
      db,
    );
    const priced: PricedLine[] = [];
    const unpriced: string[] = [];
    for (const line of input.lines) {
      const unitPrice = unitPrices.get(line.variantId);
      if (unitPrice === undefined) unpriced.push(line.key);
      else priced.push({ ...line, unitPrice });
    }
    const breakdown = calculatePrice({
      lines: priced,
      adjustments: input.adjustments ?? [],
    });
    return { ...breakdown, unpriced };
  }

  /** Totals of lines whose prices the caller already holds (e.g. an order's snapshot). */
  calculate<V extends string | null = string>(
    lines: readonly PricedLine<V>[],
    adjustments: readonly AdjustmentInput[] = [],
  ): PriceBreakdown<V> {
    return calculatePrice({ lines, adjustments });
  }
}
