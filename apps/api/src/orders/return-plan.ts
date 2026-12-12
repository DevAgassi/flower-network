import type { SaleComponent } from '../inventory/sale-basis.js';
import type { StockMovementLine } from '../inventory/stock-plan.js';

/**
 * What happens to returned pieces (ORD-04):
 * - `restock`: back on the shelf, movement `return`;
 * - `write_off`: back, then thrown away: `return` and `write_off`, so the
 *   waste is booked with its cost (the usual case for flowers);
 * - `not_returned`: the customer keeps or discards the goods, no movement
 *   (a complaint that only needs a refund, PAY-03).
 */
export const RETURN_DECISIONS = [
  'restock',
  'write_off',
  'not_returned',
] as const;
export type ReturnDecision = (typeof RETURN_DECISIONS)[number];

/** The order line facts a return needs. */
export interface ReturnOrderLine {
  id: string;
  qty: number;
  kind: 'variant' | 'custom_bouquet';
  variantId: string | null;
}

/** A requested or stored return item. */
export interface ReturnItemInput {
  orderItemId: string;
  qty: number;
  decision: ReturnDecision;
}

/** `RA-<n>`: the number the API shows for a return authorization. */
export function formatReturnNumber(n: number): string {
  return `RA-${n}`;
}

/**
 * Pieces of each line still open for a return: the line quantity minus the
 * items of the order's other `authorized` and `received` returns (`taken`),
 * whatever their decision. Never below 0.
 */
export function returnableQty(
  lines: readonly ReturnOrderLine[],
  taken: readonly Pick<ReturnItemInput, 'orderItemId' | 'qty'>[],
): Map<string, number> {
  const open = new Map(lines.map((l) => [l.id, l.qty]));
  for (const t of taken) {
    const left = open.get(t.orderItemId);
    if (left !== undefined) open.set(t.orderItemId, Math.max(0, left - t.qty));
  }
  return open;
}

/**
 * A line goes back on the shelf only as what was taken from it: a `variant`
 * line whose sale consumed exactly its own variant. A `made_to_order` kit or
 * a custom bouquet consumed components and cannot be taken apart again.
 */
export function isRestockable(
  line: ReturnOrderLine,
  components: readonly SaleComponent[] | undefined,
): boolean {
  return (
    line.kind === 'variant' &&
    components?.length === 1 &&
    components[0]!.variantId === line.variantId
  );
}

/**
 * Whether the sale of a line left what a return needs: at least one consumed
 * component, each a whole number of pieces per unit of the line.
 */
export function hasSaleBasis(
  line: ReturnOrderLine,
  components: readonly SaleComponent[] | undefined,
): boolean {
  return (
    !!components?.length && components.every((c) => c.qty % line.qty === 0)
  );
}

export interface ReturnProblems {
  /** Requested `orderItemId`s that are not lines of the order (`400`). */
  unknownLines: string[];
  /** Lines asked to be restocked that cannot be (`400`). */
  notRestockable: string[];
  /**
   * Lines asked to come back (`restock`, `write_off`) whose sale left no
   * usable record: no consumed reservation, or a component that is not a
   * whole number of pieces per unit. A data inconsistency, refused before
   * anything is stored (`409`) instead of failing at receive.
   */
  withoutSaleBasis: string[];
  /** Lines asked for more than is still open (`409`). */
  exceeded: { orderItemId: string; requested: number; returnable: number }[];
}

/**
 * Checks the items of one return against the order. `taken` are the items
 * of the order's other `authorized` and `received` returns (never the return
 * being checked). Quantities of one line are summed across decisions.
 */
export function findReturnProblems(
  lines: readonly ReturnOrderLine[],
  basis: ReadonlyMap<string, readonly SaleComponent[]>,
  taken: readonly Pick<ReturnItemInput, 'orderItemId' | 'qty'>[],
  items: readonly ReturnItemInput[],
): ReturnProblems {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const open = returnableQty(lines, taken);
  const requested = new Map<string, number>();
  const unknownLines = new Set<string>();
  const notRestockable = new Set<string>();
  const withoutSaleBasis = new Set<string>();
  for (const item of items) {
    const line = byId.get(item.orderItemId);
    if (!line) {
      unknownLines.add(item.orderItemId);
      continue;
    }
    if (item.decision !== 'not_returned') {
      const components = basis.get(line.id);
      if (!hasSaleBasis(line, components)) {
        withoutSaleBasis.add(line.id);
      } else if (
        item.decision === 'restock' &&
        !isRestockable(line, components)
      ) {
        notRestockable.add(line.id);
      }
    }
    requested.set(line.id, (requested.get(line.id) ?? 0) + item.qty);
  }
  const exceeded: ReturnProblems['exceeded'] = [];
  for (const [orderItemId, qty] of requested) {
    const returnable = open.get(orderItemId) ?? 0;
    if (qty > returnable) {
      exceeded.push({ orderItemId, requested: qty, returnable });
    }
  }
  return {
    unknownLines: [...unknownLines],
    notRestockable: [...notRestockable],
    withoutSaleBasis: [...withoutSaleBasis],
    exceeded,
  };
}

export interface ReturnMovementPlan {
  /** Ledger lines for one `applyMovements` call; empty when nothing moves. */
  movements: StockMovementLine[];
  /** Cost of the returned pieces per item id; `null` for `not_returned`. */
  costs: Map<string, bigint | null>;
}

/**
 * The stock movements of receiving a return at the order's location, built
 * from the sale basis (`StockReservations.saleBasis`).
 *
 * Every returned piece comes back with a `return` movement that creates a
 * batch at the sale's average unit cost and earliest batch date; a
 * `write_off` item then takes the same pieces out of that batch (`fromLine`),
 * so the waste is booked at exactly the cost they came back at. A kit or a
 * custom bouquet returns its components in proportion: a line of 2 kits that
 * consumed 6 roses returns 3 roses per kit.
 *
 * Inputs are assumed valid (`findReturnProblems` passed); a violation is a
 * bug and throws a plain `Error`.
 */
export function planReturnMovements(
  locationId: string,
  lines: readonly ReturnOrderLine[],
  basis: ReadonlyMap<string, readonly SaleComponent[]>,
  items: readonly (ReturnItemInput & { id: string })[],
  reason: string,
): ReturnMovementPlan {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const movements: StockMovementLine[] = [];
  const costs = new Map<string, bigint | null>();
  for (const item of items) {
    if (item.decision === 'not_returned') {
      costs.set(item.id, null);
      continue;
    }
    const line = byId.get(item.orderItemId);
    const components = basis.get(item.orderItemId);
    if (!line || !components?.length) {
      throw new Error(`No sale basis for order item ${item.orderItemId}`);
    }
    if (item.decision === 'restock' && !isRestockable(line, components)) {
      throw new Error(`Order item ${item.orderItemId} cannot be restocked`);
    }
    let cost = 0n;
    for (const c of components) {
      if (c.qty % line.qty !== 0) {
        throw new Error(
          `Component ${c.variantId} of order item ${line.id} is not a whole number of pieces per unit`,
        );
      }
      const pieces = (c.qty / line.qty) * item.qty;
      const index = movements.length;
      movements.push({
        locationId,
        variantId: c.variantId,
        type: 'return',
        qty: pieces,
        reason,
        batch: { unitCost: c.unitCost, receivedAt: c.receivedAt },
      });
      if (item.decision === 'write_off') {
        movements.push({
          locationId,
          variantId: c.variantId,
          type: 'write_off',
          qty: -pieces,
          reason,
          fromLine: index,
        });
      }
      cost += BigInt(pieces) * c.unitCost;
    }
    costs.set(item.id, cost);
  }
  return { movements, costs };
}

/**
 * Whether every piece of the order is physically back: for each line, the
 * `restock` and `write_off` items of its `received` returns add up to the
 * line quantity. `not_returned` items do not count (the goods stayed with the
 * customer). An order with no lines is not returned.
 */
export function isFullyReturned(
  lines: readonly ReturnOrderLine[],
  received: readonly ReturnItemInput[],
): boolean {
  if (!lines.length) return false;
  const back = new Map<string, number>();
  for (const r of received) {
    if (r.decision === 'not_returned') continue;
    back.set(r.orderItemId, (back.get(r.orderItemId) ?? 0) + r.qty);
  }
  return lines.every((l) => (back.get(l.id) ?? 0) >= l.qty);
}
