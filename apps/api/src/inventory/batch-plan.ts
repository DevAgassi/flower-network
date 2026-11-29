import {
  InsufficientBatchStockException,
  normalized,
  stockKey,
  type StockKey,
  type StockMovementLine,
} from './stock-plan.js';

/** An open batch (`qty_remaining > 0`) as loaded under the stock lock. */
export interface OpenBatch extends StockKey {
  id: string;
  receivedAt: Date;
  qtyRemaining: number;
  unitCost: bigint;
}

/** The part of one batch a movement created or took. */
export interface BatchShare {
  batchId: string;
  qty: number;
  unitCost: bigint;
  receivedAt: Date;
}

/** A batch to insert, created by the incoming line `lineIndex`. */
export interface NewBatch extends StockKey {
  id: string;
  lineIndex: number;
  receivedAt: Date;
  qtyReceived: number;
  /** After every line of the document, so possibly below `qtyReceived`. */
  qtyRemaining: number;
  unitCost: bigint;
}

/** Pieces the outgoing line `lineIndex` took from `batchId`. */
export interface Consumption {
  lineIndex: number;
  batchId: string;
  qty: number;
}

export interface BatchPlan {
  created: NewBatch[];
  consumed: Consumption[];
  /** New `qty_remaining` of every existing batch the lines took from. */
  remaining: Map<string, number>;
  /** Per line, in line order: the batch it created or the batches it took from. */
  shares: BatchShare[][];
}

interface QueuedBatch {
  id: string;
  receivedAt: Date;
  qtyRemaining: number;
  unitCost: bigint;
  isNew: boolean;
}

/**
 * FIFO over batches for one document, applied after `planMovements` has
 * accepted the lines (so no key runs short). Lines go in the given order: an
 * incoming line creates one batch, placed in its key's queue by
 * `(received_at, id)`, so a transfer with an older date leaves first; an
 * outgoing line takes pieces from the head of the queue, across batches, or,
 * with `batchId`, only from that batch wherever it sits in the queue, or,
 * with `fromLine`, only from the batch an earlier line created. Pinned
 * lines that name a batch of another key, a closed batch or one with too few
 * pieces fail with `409 insufficient_batch_stock` listing every short batch.
 *
 * `physical` holds the locked `physical_qty` per `stockKey` and `open` every
 * open batch of those keys. Batches that do not add up to the physical
 * quantity, or run dry under an accepted line, mean the ledger and the
 * batches diverged: a bug, so a plain `Error`.
 */
export function planBatches(
  physical: ReadonlyMap<string, number>,
  open: readonly OpenBatch[],
  lines: readonly StockMovementLine[],
  now: Date,
  newId: () => string,
): BatchPlan {
  const queues = new Map<string, QueuedBatch[]>();
  for (const b of open) {
    const key = stockKey(normalized(b));
    const queue = queues.get(key) ?? [];
    queue.push({
      id: b.id,
      receivedAt: b.receivedAt,
      qtyRemaining: b.qtyRemaining,
      unitCost: b.unitCost,
      isNew: false,
    });
    queues.set(key, queue);
  }
  for (const [key, qty] of physical) {
    const queue = queues.get(key) ?? [];
    const sum = queue.reduce((n, b) => n + b.qtyRemaining, 0);
    if (sum !== qty) throw outOfSync(key, `batches hold ${sum}, stock ${qty}`);
    queue.sort(fifo);
    queues.set(key, queue);
  }
  for (const key of queues.keys()) {
    if (!physical.has(key)) throw outOfSync(key, 'batch of an unlocked key');
  }

  assertPinnedBatches(queues, lines);

  const created: NewBatch[] = [];
  const consumed: Consumption[] = [];
  const touched = new Map<string, QueuedBatch>();
  const shares: BatchShare[][] = [];
  const planLine = (
    line: StockMovementLine,
    lineIndex: number,
  ): BatchShare[] => {
    const key = stockKey(normalized(line));
    const queue = queues.get(key) ?? [];
    queues.set(key, queue);

    if (line.qty > 0) {
      if (!line.batch) throw new Error(`A ${line.type} line needs a batch`);
      const { costOfLines, unitCost, receivedAt } = line.batch;
      if (!costOfLines && unitCost === undefined) {
        throw new Error(`A ${line.type} batch needs a unit cost`);
      }
      const batch: QueuedBatch = {
        id: newId(),
        receivedAt: receivedAt ?? now,
        qtyRemaining: line.qty,
        unitCost: costOfLines
          ? unitCostOf(
              costOfLines.map((i) => shares[i]),
              line.qty,
            )
          : (unitCost as bigint),
        isNew: true,
      };
      const at = queue.findIndex((b) => fifo(batch, b) < 0);
      queue.splice(at === -1 ? queue.length : at, 0, batch);
      created.push({
        id: batch.id,
        lineIndex,
        locationId: line.locationId,
        variantId: line.variantId,
        receivedAt: batch.receivedAt,
        qtyReceived: line.qty,
        qtyRemaining: line.qty,
        unitCost: batch.unitCost,
      });
      return [share(batch, line.qty)];
    }

    const taken: BatchShare[] = [];
    let need = -line.qty;
    if (line.fromLine !== undefined) {
      const source = created.find((b) => b.lineIndex === line.fromLine);
      const at = queue.findIndex((b) => b.id === source?.id);
      const batch = queue[at];
      // `assertValidLines` checked that `fromLine` is an earlier adding line
      // of this key; its batch is short only if other lines of the document
      // took from it first, a bug of the caller.
      if (!batch || batch.qtyRemaining < need) {
        throw new Error(
          `Batch of line ${line.fromLine} holds too few pieces for line ${lineIndex}`,
        );
      }
      batch.qtyRemaining -= need;
      if (batch.qtyRemaining === 0) queue.splice(at, 1);
      consumed.push({ lineIndex, batchId: batch.id, qty: need });
      return [share(batch, need)];
    }
    if (line.batchId !== undefined) {
      const at = queue.findIndex((b) => b.id === line.batchId);
      const pinned = queue[at];
      // `assertPinnedBatches` checked the batch before any line ran; it can
      // only be short now if an earlier FIFO line of this document took from
      // it, which is a bug of the caller (pinned lines go first).
      if (!pinned || pinned.qtyRemaining < need) {
        throw new Error(
          `Pinned batch ${line.batchId} was consumed by an earlier line (line ${lineIndex}): pass pinned lines before FIFO lines`,
        );
      }
      pinned.qtyRemaining -= need;
      if (pinned.qtyRemaining === 0) queue.splice(at, 1);
      if (!pinned.isNew) touched.set(pinned.id, pinned);
      consumed.push({ lineIndex, batchId: pinned.id, qty: need });
      return [share(pinned, need)];
    }
    while (need > 0) {
      const head = queue[0];
      if (!head) throw outOfSync(key, `no batch left for line ${lineIndex}`);
      const qty = Math.min(need, head.qtyRemaining);
      head.qtyRemaining -= qty;
      need -= qty;
      if (head.qtyRemaining === 0) queue.shift();
      if (!head.isNew) touched.set(head.id, head);
      consumed.push({ lineIndex, batchId: head.id, qty });
      taken.push(share(head, qty));
    }
    return taken;
  };
  // A loop, not `map`: `costOfLines` reads the shares of earlier lines.
  for (const [lineIndex, line] of lines.entries()) {
    shares.push(planLine(line, lineIndex));
  }

  const finalNew = new Map<string, number>();
  for (const queue of queues.values()) {
    for (const b of queue) if (b.isNew) finalNew.set(b.id, b.qtyRemaining);
  }
  for (const b of created) b.qtyRemaining = finalNew.get(b.id) ?? 0;

  const remaining = new Map(
    [...touched.values()].map((b) => [b.id, b.qtyRemaining]),
  );
  return { created, consumed, remaining, shares };
}

/**
 * Every pinned line must find its batch in its key's queue with enough pieces.
 * Requests for one batch are summed; all short batches are reported at once.
 * Only batches open before the document count: a batch created by the same
 * document cannot be pinned.
 */
function assertPinnedBatches(
  queues: ReadonlyMap<string, QueuedBatch[]>,
  lines: readonly StockMovementLine[],
): void {
  const wanted = new Map<string, { available: number; requested: number }>();
  for (const line of lines) {
    if (line.qty > 0 || line.batchId === undefined) continue;
    const { batchId } = line;
    const queue = queues.get(stockKey(normalized(line))) ?? [];
    const item = wanted.get(batchId) ?? {
      available: queue.find((b) => b.id === batchId)?.qtyRemaining ?? 0,
      requested: 0,
    };
    item.requested -= line.qty;
    wanted.set(batchId, item);
  }
  const short = [...wanted]
    .filter(([, w]) => w.available < w.requested)
    .map(([batchId, w]) => ({ batchId, ...w }));
  if (short.length) throw new InsufficientBatchStockException(short);
}

/**
 * Minor units per piece of `qty` pieces made from the given shares: their total
 * cost divided by `qty`, rounded half up. `assertValidLines` checked that the
 * indexes name earlier removing lines, so every share list exists.
 */
export function unitCostOf(
  sources: readonly (readonly BatchShare[] | undefined)[],
  qty: number,
): bigint {
  let total = 0n;
  for (const list of sources) {
    if (!list) throw new Error('costOfLines names a line not planned yet');
    for (const s of list) total += BigInt(s.qty) * s.unitCost;
  }
  const n = BigInt(qty);
  return (total * 2n + n) / (2n * n);
}

/** FIFO order: oldest `received_at` first, then id. */
function fifo(
  a: { receivedAt: Date; id: string },
  b: { receivedAt: Date; id: string },
): number {
  const byDate = a.receivedAt.getTime() - b.receivedAt.getTime();
  if (byDate !== 0) return byDate;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function share(b: QueuedBatch, qty: number): BatchShare {
  return { batchId: b.id, qty, unitCost: b.unitCost, receivedAt: b.receivedAt };
}

function outOfSync(key: string, detail: string): Error {
  return new Error(`stock batches out of sync for ${key}: ${detail}`);
}
