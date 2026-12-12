# Recipe: transactions, locks, stock and money, outbox events

References: `apps/api/src/procurement/goods-receipts.service.ts` (`post`, `cancel`, `lock`, `validate`), `apps/api/src/catalog/media.service.ts` (`remove` + `deleteObject`), `apps/api/src/notifications/notification-sender.service.ts` (`handle`), `apps/api/src/pos/pos-feed-publisher.service.ts`.

## A document lifecycle (draft → posted → cancelled)

```ts
async post(user: AuthenticatedUser, id: string): Promise<ReceiptView> {
  const { receipt, posted } = await this.db.transaction(async (tx) => {
    const current = await this.lock(tx, id);              // SELECT … FOR UPDATE, 404 when missing
    assertLocationAccess(user, current.locationId);
    if (current.status === 'posted') return { receipt: current, posted: false };   // idempotent
    if (current.status === 'cancelled') throw new ConflictException('Goods receipt is cancelled');
    await this.validate({ … }, tx);                        // every check on tx, not this.db
    await this.ledger.applyMovements(tx, { type: 'goods_receipt', id }, user.id, lines);
    const [row] = await tx.update(goodsReceipts).set({ status: 'posted', postedAt: new Date() })
      .where(eq(goodsReceipts.id, id)).returning();
    return { receipt: row, posted: true };
  });
  if (posted) this.logger.log(`Goods receipt ${id} posted`);  // log after the commit
  return this.view(this.db, receipt);
}

private async lock(tx: Transaction, id: string) {
  const [row] = await tx.select().from(goodsReceipts).where(eq(goodsReceipts.id, id)).for('update');
  if (!row) throw new NotFoundException('Goods receipt not found');
  return row;
}
```

Rules:

- Lock first, then read and validate on the same `tx`. Repeating an action that already happened returns the current state (idempotent); a forbidden transition is `409`.
- Several rows of one kind: lock them in id order (deadlock otherwise; IAM-02, PAY-02 webhook).
- Log and publish side effects **after** the commit, never inside the callback.
- Stock changes only through `StockLedger` (`inventory/stock-ledger.service.ts`) inside the caller's transaction, which writes `stock_movements`, batches and consumptions. Never update `stock` or batches directly. This is L3: the main assistant designs it.
- Money is `bigint` minor units end to end; compare and sum bigints, never numbers. Values above 2^53 must survive (e2e has such a case in goods receipts).
- Order amounts after placement change only through `OrderUpdater.update(tx, orderId)`; order, payment and shipment states only through `OrderTransitions`, which records `StateChanges` (`docs/modules/orders/order-states.md`).

## Writing an outbox message

```ts
import { Outbox } from '@nestjs/outbox';
import type { AppOutbox } from '../outbox/outbox.module.js';

constructor(@Inject(Outbox) private readonly outbox: AppOutbox) {}

await this.db.transaction(async (tx) => {
  // … the change …
  await this.outbox.add(tx, {
    topic: MEDIA_DELETED_TOPIC,              // '<module>.<thing>.<happened>', exported const
    key: productId,                          // ordering key: messages of one key are handled in order
    payload: { mediaId, productId, storageKey } satisfies MediaDeletedPayload,
  });
});
this.outbox.notify();                        // wake the relay after the commit
```

Topic constants and payload interfaces live in the producing module (`orders/order-events.ts`); payloads hold ids and ISO strings, never bigint or Date.

## Handling a message

```ts
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';

/** Permanent: the inbox is keyed by it. Never rename. */
const CLEANUP_CONSUMER = 'catalog-media-object-cleanup';

@OnOutboxMessage(MEDIA_DELETED_TOPIC, { consumer: CLEANUP_CONSUMER })
async deleteObject(payload: MediaDeletedPayload, ctx: OutboxHandlerContext<Transaction>): Promise<void> {
  await this.storage.delete(payload.storageKey, ctx.signal);   // harmless when repeated
}
```

- A handler runs at least once: make it idempotent. When it writes to the database, write inside `ctx.processInTransaction(tx, async () => …)` so the inbox record commits with the change (`notification-sender.service.ts`).
- A handler that only publishes a hint (Redis, a cache drop) needs no inbox write (`pos-feed-publisher.service.ts`).
- Throw to retry; per-topic backoff is configured in `app.module.ts` (`AppOutboxModule.register({ topicBackoff })`).
- An e2e spec that replaces a handler's provider must go into `ALONE` in `apps/api/vitest.config.e2e.ts`: the relay of other specs would otherwise deliver its messages.

## Reading under concurrency

- A row claimed by a worker: `.for('update', { skipLocked: true })`.
- Testing a lock wait: hold the lock in your own transaction, start the request, poll `pg_stat_activity` until it waits (`wait_event_type = 'Lock'`), then release (`docs/modules/pos/journal.md`). Parallel `Promise.all` alone proves nothing about the order.
