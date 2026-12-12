import { ConflictException } from '@nestjs/common';
import type { StockMovementType, StockSourceType } from './inventory.schema.js';

/** One change requested by a document: a signed number of pieces. */
export interface StockMovementLine {
  locationId: string;
  variantId: string;
  type: StockMovementType;
  /** Signed pieces: positive in, negative out, never 0. */
  qty: number;
  reason?: string | null;
  /**
   * The batch a line that adds stock creates (required then, forbidden on a
   * line that removes stock), see `BatchInput`.
   */
  batch?: BatchInput;
  /**
   * A line that removes stock may name the batch the pieces come from instead
   * of FIFO (a write-off of a damaged fresh delivery). Forbidden on a line
   * that adds stock.
   */
  batchId?: string;
  /**
   * A line that removes stock may take its pieces from the batch created by
   * an earlier adding line of the same call (its index), of the same location
   * and variant: a transfer books the pieces lost on the way against the
   * batches it has just mirrored, not the receiver's own stock. Forbidden on
   * a line that adds stock and together with `batchId`.
   */
  fromLine?: number;
}

/**
 * What an incoming line knows about the batch it creates: its unit cost,
 * either fixed or derived from earlier lines of the same call, and, for a
 * transfer, the date the pieces first arrived (defaults to now).
 */
export type BatchInput = { receivedAt?: Date } & (
  | {
      /** Minor units per piece, `>= 0`. */
      unitCost: bigint;
      costOfLines?: never;
    }
  | {
      /**
       * Indexes of earlier removing lines of the same call, of any location
       * and variant: the batch's unit cost is the cost of the pieces they
       * took (their batch shares), divided by this line's quantity and
       * rounded half up to a minor unit. An assembled bouquet costs what its
       * flowers cost.
       */
      costOfLines: readonly number[];
      unitCost?: never;
    }
);

/** The document a set of movements comes from. */
export interface StockSource {
  type: StockSourceType;
  id: string;
}

/** A line with the physical quantity it leaves behind. */
export interface PlannedMovement extends StockMovementLine {
  qtyAfter: number;
}

/** `location_id` + `variant_id`: the identity of a `location_stocks` row. */
export interface StockKey {
  locationId: string;
  variantId: string;
}

const INCOMING: ReadonlySet<StockMovementType> = new Set([
  'receipt',
  'return',
  'transfer_in',
  'assembly_produce',
]);

/** Which documents may cause which movement types (docs/modules/inventory/ledger.md). */
const SOURCES: Record<StockMovementType, readonly StockSourceType[]> = {
  receipt: ['goods_receipt'],
  sale_online: ['order'],
  sale_pos: ['order'],
  return: ['return'],
  // A write-off document, or a returned item that is thrown away.
  write_off: ['write_off', 'return'],
  transfer_out: ['stock_transfer'],
  transfer_in: ['stock_transfer'],
  transfer_loss: ['stock_transfer'],
  assembly_consume: ['assembly'],
  assembly_produce: ['assembly'],
  count_adjustment: ['stock_count'],
};

/** Upper bound of a PostgreSQL `integer`. */
const MAX_QTY = 2_147_483_647;

/** Upper bound of a PostgreSQL `bigint`. */
const MAX_BIGINT = 9_223_372_036_854_775_807n;

export function stockKey(key: StockKey): string {
  return `${key.locationId}/${key.variantId}`;
}

/**
 * Distinct keys of the lines in the one order every writer of
 * `location_stocks` locks them in, so two transactions never deadlock.
 * Lowercase UUID strings compare the way PostgreSQL compares `uuid`.
 */
export function lockOrder(keys: readonly StockKey[]): StockKey[] {
  const unique = new Map<string, StockKey>();
  for (const k of keys) {
    const key = {
      locationId: k.locationId.toLowerCase(),
      variantId: k.variantId.toLowerCase(),
    };
    unique.set(stockKey(key), key);
  }
  return [...unique.values()].sort((a, b) =>
    a.locationId === b.locationId
      ? compare(a.variantId, b.variantId)
      : compare(a.locationId, b.locationId),
  );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Checks the lines of one document. A failure here is a bug in the calling
 * document, not a user mistake, so it throws a plain `Error` (500).
 */
export function assertValidLines(
  source: StockSource,
  lines: readonly StockMovementLine[],
): void {
  if (!lines.length)
    throw new Error('A stock document needs at least one line');
  for (const [index, line] of lines.entries()) {
    const { type, qty } = line;
    if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > MAX_QTY) {
      throw new Error(`Invalid quantity ${qty} for a ${type} movement`);
    }
    if (type !== 'count_adjustment' && INCOMING.has(type) !== qty > 0) {
      throw new Error(`A ${type} movement cannot have quantity ${qty}`);
    }
    if (!SOURCES[type].includes(source.type)) {
      throw new Error(`A ${type} movement cannot come from a ${source.type}`);
    }
    assertValidBatch(lines, index);
    assertValidFromLine(lines, index);
  }
}

/** `fromLine` names an earlier adding line of the same key. */
function assertValidFromLine(
  lines: readonly StockMovementLine[],
  index: number,
): void {
  const line = lines[index];
  const { fromLine, type } = line;
  if (fromLine === undefined) return;
  if (line.qty > 0) {
    throw new Error(`A ${type} movement adding stock cannot use fromLine`);
  }
  if (line.batchId !== undefined) {
    throw new Error(`A ${type} movement cannot name both batchId and fromLine`);
  }
  const target = Number.isInteger(fromLine) ? lines[fromLine] : undefined;
  if (
    !target ||
    fromLine >= index ||
    target.qty <= 0 ||
    stockKey(normalized(target)) !== stockKey(normalized(line))
  ) {
    throw new Error(
      `Line ${index}: fromLine ${fromLine} is not an earlier adding line of the same location and variant`,
    );
  }
}

/**
 * A line that adds stock creates a batch; one that removes stock does not
 * (it may only name an existing one through `batchId`).
 */
function assertValidBatch(
  lines: readonly StockMovementLine[],
  index: number,
): void {
  const line = lines[index];
  const { type, qty, batch } = line;
  if (qty < 0) {
    if (batch !== undefined) {
      throw new Error(
        `A ${type} movement removing stock cannot create a batch`,
      );
    }
    return;
  }
  if (line.batchId !== undefined) {
    throw new Error(`A ${type} movement adding stock cannot name a batch`);
  }
  if (batch === undefined) {
    throw new Error(`A ${type} movement adding stock needs a batch`);
  }
  const { unitCost, costOfLines, receivedAt } = batch;
  if (costOfLines !== undefined) {
    if (unitCost !== undefined) {
      throw new Error(
        `A ${type} batch cannot have both unitCost and costOfLines`,
      );
    }
    assertValidCostOfLines(lines, index, costOfLines);
  } else if (
    typeof unitCost !== 'bigint' ||
    unitCost < 0n ||
    unitCost > MAX_BIGINT
  ) {
    throw new Error(
      `Invalid unit cost ${String(unitCost)} for a ${type} batch`,
    );
  }
  if (
    receivedAt !== undefined &&
    !(receivedAt instanceof Date && Number.isFinite(receivedAt.getTime()))
  ) {
    throw new Error(`Invalid received date for a ${type} batch`);
  }
}

/** `costOfLines` names distinct earlier removing lines, at least one. */
function assertValidCostOfLines(
  lines: readonly StockMovementLine[],
  index: number,
  costOfLines: readonly number[],
): void {
  const bad =
    !Array.isArray(costOfLines) ||
    !costOfLines.length ||
    new Set(costOfLines).size !== costOfLines.length ||
    costOfLines.some(
      (i) => !Number.isInteger(i) || i < 0 || i >= index || lines[i].qty >= 0,
    );
  if (bad) {
    throw new Error(
      `Line ${index}: costOfLines must name distinct earlier removing lines`,
    );
  }
}

/**
 * Applies the lines, in the given order, to the current physical quantities
 * (keyed by `stockKey`, missing = 0). Every intermediate quantity must stay
 * `>= 0`; otherwise `409` naming every short item, and nothing is written.
 */
export function planMovements(
  current: ReadonlyMap<string, number>,
  lines: readonly StockMovementLine[],
): { movements: PlannedMovement[]; balances: Map<string, number> } {
  const balances = new Map<string, number>();
  const short = new Map<
    string,
    StockKey & { available: number; requested: number }
  >();
  const movements = lines.map((line) => {
    const key = stockKey(normalized(line));
    const before = balances.get(key) ?? current.get(key) ?? 0;
    const after = before + line.qty;
    if (after < 0 && !short.has(key)) {
      short.set(key, {
        locationId: line.locationId,
        variantId: line.variantId,
        available: before,
        requested: -line.qty,
      });
    }
    if (after > MAX_QTY) {
      throw new ConflictException('Stock quantity is too large');
    }
    balances.set(key, after);
    return { ...line, qtyAfter: after };
  });
  if (short.size) throw new InsufficientStockException([...short.values()]);
  return { movements, balances };
}

export function normalized(key: StockKey): StockKey {
  return {
    locationId: key.locationId.toLowerCase(),
    variantId: key.variantId.toLowerCase(),
  };
}

/** `409`: a movement would take physical stock below zero. */
export class InsufficientStockException extends ConflictException {
  constructor(
    readonly items: (StockKey & { available: number; requested: number })[],
  ) {
    super({
      statusCode: 409,
      error: 'Conflict',
      message: 'Insufficient stock',
      code: 'insufficient_stock',
      items,
    });
  }
}

/** `409`: a batch named by a line holds fewer pieces than requested. */
export class InsufficientBatchStockException extends ConflictException {
  constructor(
    readonly items: { batchId: string; available: number; requested: number }[],
  ) {
    super({
      statusCode: 409,
      error: 'Conflict',
      message: 'Insufficient stock in batch',
      code: 'insufficient_batch_stock',
      items,
    });
  }
}
