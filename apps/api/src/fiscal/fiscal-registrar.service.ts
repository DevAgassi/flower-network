import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Counter, Registry } from '@prometheus-io/client';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { UsersService } from '../identity/users.service.js';
import { OrderNotifier } from '../orders/order-notifier.service.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  FISCAL_DOCUMENT_RECORDED_TOPIC,
  type FiscalCashier,
  type FiscalDocumentInput,
  type FiscalDocumentRecordedPayload,
  type FiscalProvider,
  type FiscalQueue,
  type FiscalRegisterRef,
  type FiscalRegistration,
  ONLINE_QUEUE,
  PermanentFiscalError,
  fiscalQueueKey,
} from './fiscal-provider.js';
import { FiscalProviders } from './fiscal-providers.js';
import { type FiscalDocument, fiscalDocuments } from './fiscal.schema.js';
import { fromStoredLines, storedReceiptLineSchema } from './receipt-lines.js';

/** Permanent: the outbox inbox is keyed by it. Never rename. */
const REGISTRAR_CONSUMER = 'fiscal-registrar';

/** Documents one run registers before it yields; the sweep continues. */
const MAX_PER_RUN = 100;

/** Longest `last_error` kept. */
const LAST_ERROR_MAX = 500;

/**
 * The registrar's own limit on one provider call. The provider contract asks
 * for 10 s; this guard keeps a provider that ignores it from holding the
 * store's queue (and a database connection) forever.
 */
export const PROVIDER_CALL_TIMEOUT_MS = 15_000;

/**
 * Delay before the next attempt after `attempts` failed ones: 30 s, doubling,
 * capped at 10 min. There is no last attempt: a fiscal document must be
 * registered eventually, so transient errors are retried for as long as they
 * last.
 */
export function fiscalRetryDelayMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(attempts - 1, 10));
  return Math.min(30_000 * 2 ** exponent, 600_000);
}

/** What one step of a store's queue did. */
export type RegistrationStep =
  /** The head document was registered; go on. */
  | 'registered'
  /** The provider rejected the head document for good; it is `failed`; go on. */
  | 'failed'
  /** A transient error: the head document waits for its backoff; stop. */
  | 'retry'
  /** The head document is not due yet; stop. */
  | 'waiting'
  /** Nothing pending; stop. */
  | 'empty'
  /** Another registrar holds the store's queue; stop. */
  | 'busy';

/** How a run of a store's queue ended. */
export type QueueOutcome = Exclude<RegistrationStep, 'registered' | 'failed'>;

/** The queue a stored document is registered in. */
export function queueOf(
  row: Pick<FiscalDocument, 'register' | 'locationId'>,
): FiscalQueue {
  if (row.register === 'online') return ONLINE_QUEUE;
  if (!row.locationId) {
    // Impossible by CHECK fiscal_documents_register.
    throw new Error('A counter fiscal document has no store');
  }
  return { register: 'counter', locationId: row.locationId };
}

/** The queue an outbox message wakes; a message without `register` is a counter's. */
export function queueOfMessage(
  payload: FiscalDocumentRecordedPayload,
): FiscalQueue {
  if (payload.register === 'online') return ONLINE_QUEUE;
  if (!payload.locationId) {
    throw new Error(`Fiscal message of ${payload.documentId} has no store`);
  }
  return { register: 'counter', locationId: payload.locationId };
}

/**
 * Builds the provider's input from a stored document (pure). `cashier` is
 * the person at the till for a counter document and ignored online (the
 * online register signs with its own). Throws on a document that does not
 * match its kind or register: a bug of the recorder.
 */
export function toProviderInput(
  row: FiscalDocument,
  cashier: FiscalCashier | null,
  currency: string,
  relatedProviderRef: string | null,
): FiscalDocumentInput {
  const online = row.register === 'online';
  const register: FiscalRegisterRef = online
    ? { register: 'online', locationId: null }
    : { register: 'counter', locationId: required(row.locationId, row) };
  if (!online && !cashier) {
    throw new Error(`Counter fiscal document ${row.id} has no cashier`);
  }
  const base = {
    ...register,
    documentId: row.id,
    shiftId: required(online ? row.onlineShiftId : row.cashShiftId, row),
    cashier: online ? null : cashier,
    occurredAt: row.createdAt,
    currency,
  };
  switch (row.kind) {
    case 'shift_open':
      return {
        ...base,
        kind: row.kind,
        openingCash: online ? 0n : BigInt(row.payload.openingCash ?? '0'),
      };
    case 'shift_close':
      return { ...base, kind: row.kind };
    case 'cash_in':
    case 'cash_out':
      if (online) {
        throw new Error(`Online fiscal document ${row.id} is a ${row.kind}`);
      }
      return { ...base, kind: row.kind, amount: required(row.amount, row) };
    case 'sale':
    case 'return': {
      const lines = storedReceiptLineSchema.array().parse(row.payload.lines);
      if (!row.payload.orderNumber) {
        throw new Error(`Fiscal document ${row.id} has no order number`);
      }
      return {
        ...base,
        kind: row.kind,
        method: required(row.method, row),
        amount: required(row.amount, row),
        cashRounding: row.cashRounding,
        cashRoundingStep: row.payload.cashRoundingStep ?? null,
        orderNumber: row.payload.orderNumber,
        lines: fromStoredLines(lines),
        relatedProviderRef: row.kind === 'return' ? relatedProviderRef : null,
        paymentProvider: online ? (row.payload.paymentProvider ?? null) : null,
        paymentRef: online ? (row.payload.paymentRef ?? null) : null,
      };
    }
  }
}

function required<T>(value: T | null, row: FiscalDocument): T {
  if (value === null) {
    throw new Error(`Fiscal document ${row.id} (${row.kind}) is incomplete`);
  }
  return value;
}

/** A provider call that took longer than the registrar waits. */
class ProviderTimeoutError extends Error {
  constructor() {
    super(
      `The fiscal provider did not answer in ${PROVIDER_CALL_TIMEOUT_MS} ms`,
    );
    this.name = 'ProviderTimeoutError';
  }
}

/**
 * Registers fiscal documents at the provider, per queue (FSC-01, FSC-02): one
 * queue per store's counter and one for the online register. Within a queue,
 * one document at a time in `seq` order, so a receipt never reaches the
 * register before its shift is open and the Z-report is always last.
 *
 * Each step is one transaction: it takes the queue's advisory lock with
 * `pg_try_advisory_xact_lock` (another registrar → `busy`), locks the oldest
 * pending document, calls the provider and records the outcome. The
 * provider call runs inside the transaction on purpose: the lock must cover
 * it, or two registrars could send the same document. If the outcome cannot
 * be stored after a successful call, the document stays `pending` and the
 * next attempt sends it again with the same id, which the provider answers
 * with the first registration (the provider contract).
 *
 * Why `seq` order is safe: a cash close, cash in / out and a counter refund
 * lock the cash shift `FOR UPDATE` and so wait for every sale in flight; the
 * shift open commits before any sale of the shift. So a document's `seq` is
 * allocated after every document it must follow has committed. Two sales may
 * commit out of `seq` order; their relative order does not matter. Online,
 * receipts hold the online shift `FOR SHARE` and its close takes it `FOR
 * UPDATE`, which gives the same guarantee (`FiscalDocuments`).
 *
 * A registered online receipt enqueues the customer's receipt email in the
 * same transaction (`OrderNotifier.fiscalReceipt`), so it is sent once, and
 * only with a fiscal number.
 *
 * Woken by the outbox message of every recorded document, and by a sweep
 * every minute for retries that are due and messages the relay gave up on.
 */
@Injectable()
export class FiscalRegistrar {
  private readonly logger = new Logger(FiscalRegistrar.name);
  private readonly results: Counter<
    'provider' | 'register' | 'kind' | 'result'
  >;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly providers: FiscalProviders,
    private readonly users: UsersService,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
    private readonly notifier: OrderNotifier,
    registry: Registry,
  ) {
    this.results = new Counter({
      name: 'fiscal_documents_registrations_total',
      help: 'Fiscal document registration attempts by provider, register (counter, online), kind and result (registered, retry, failed)',
      labelNames: ['provider', 'register', 'kind', 'result'],
      registers: [registry],
    });
  }

  @OnOutboxMessage(FISCAL_DOCUMENT_RECORDED_TOPIC, {
    consumer: REGISTRAR_CONSUMER,
  })
  async handle(payload: FiscalDocumentRecordedPayload): Promise<void> {
    const queue = queueOfMessage(payload);
    const outcome = await this.processQueue(queue);
    // The registrar that holds the queue may have read the queue before this
    // document committed: retry the message rather than lose the wake-up.
    if (outcome === 'busy') {
      throw new Error(
        `Fiscal queue ${fiscalQueueKey(queue)} is busy, retrying`,
      );
    }
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: 'fiscal-registration-sweep' })
  async sweep(): Promise<void> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return;
    const due = await this.db
      .selectDistinct({
        register: fiscalDocuments.register,
        locationId: fiscalDocuments.locationId,
      })
      .from(fiscalDocuments)
      .where(
        and(
          eq(fiscalDocuments.state, 'pending'),
          lte(fiscalDocuments.nextAttemptAt, sql`now()`),
        ),
      );
    // Online receipts carry their order's store: one online queue for all.
    const queues = new Map<string, FiscalQueue>();
    for (const row of due) {
      const queue = queueOf(row);
      queues.set(fiscalQueueKey(queue), queue);
    }
    for (const queue of queues.values()) {
      try {
        await this.processQueue(queue);
      } catch (error) {
        this.logger.error(
          `Fiscal sweep of queue ${fiscalQueueKey(queue)} failed: ${describe(error)}`,
        );
      }
    }
  }

  /** Registers the queue's pending documents in order until one has to wait. */
  async processQueue(queue: FiscalQueue): Promise<QueueOutcome> {
    for (let i = 0; i < MAX_PER_RUN; i += 1) {
      const step = await this.registerNext(queue);
      if (step !== 'registered' && step !== 'failed') return step;
    }
    return 'waiting';
  }

  /** One step: the oldest pending document of the queue, if it is due. */
  async registerNext(queue: FiscalQueue): Promise<RegistrationStep> {
    let log: (() => void) | undefined;
    const step = await this.db.transaction(async (tx) => {
      if (!(await this.tryLockQueue(tx, queue))) return 'busy' as const;
      const [head] = await tx
        .select({
          row: fiscalDocuments,
          due: sql<boolean>`${fiscalDocuments.nextAttemptAt} <= now()`,
        })
        .from(fiscalDocuments)
        .where(
          and(
            eq(fiscalDocuments.register, queue.register),
            queue.register === 'counter'
              ? eq(fiscalDocuments.locationId, queue.locationId)
              : undefined,
            eq(fiscalDocuments.state, 'pending'),
          ),
        )
        .orderBy(asc(fiscalDocuments.seq))
        .limit(1)
        // Not `update`: that blocks the foreign key check of a return document
        // pointing at this sale, and a refund holding the order would deadlock
        // with the receipt email below (#218).
        .for('no key update');
      if (!head) return 'empty' as const;
      if (!head.due) return 'waiting' as const;
      const result = await this.attempt(tx, head.row);
      log = result.log;
      return result.step;
    });
    // Logged after the commit, so a rolled-back outcome is never reported.
    log?.();
    return step;
  }

  private async tryLockQueue(
    tx: Transaction,
    queue: FiscalQueue,
  ): Promise<boolean> {
    // Counter: `fiscal:<store id>` as in FSC-01; online: `fiscal:online`.
    const result = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${`fiscal:${fiscalQueueKey(queue)}`}::text, 0)) as locked`,
    );
    return result.rows[0]?.locked === true;
  }

  private async attempt(
    tx: Transaction,
    row: FiscalDocument,
  ): Promise<{ step: RegistrationStep; log?: () => void }> {
    const provider = this.providers.get(row.provider);
    if (!provider) {
      // Switched off or replaced while documents were pending. They wait
      // (and so does the rest of the store's queue) until it is back: a
      // fiscal document is never dropped because of configuration.
      return this.retry(
        tx,
        row,
        `Fiscal provider "${row.provider}" is not enabled`,
      );
    }
    // On `tx`: this connection holds the queue's lock, and a second one from
    // the pool per waiting queue could drain it. A database error here rolls
    // the step back and is not counted as an attempt.
    const { currency } = await this.settings.read(tx);
    const relatedProviderRef = await this.relatedProviderRef(tx, row);
    const cashier = await this.cashierOf(tx, row);
    let input: FiscalDocumentInput;
    try {
      input = toProviderInput(row, cashier, currency, relatedProviderRef);
    } catch (error) {
      // A stored document that does not match its kind never gets better.
      return this.fail(
        tx,
        row,
        provider,
        new PermanentFiscalError(`Invalid document: ${describe(error)}`),
      );
    }
    let registration: FiscalRegistration;
    try {
      registration = await this.call(provider, input);
    } catch (error) {
      if (error instanceof PermanentFiscalError) {
        return this.fail(tx, row, provider, error);
      }
      return this.retry(tx, row, describe(error), provider);
    }
    const [registered] = await tx
      .update(fiscalDocuments)
      .set({
        state: 'registered',
        fiscalNumber: registration.fiscalNumber,
        providerRef: registration.providerRef,
        receiptUrl: registration.receiptUrl,
        registeredAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(fiscalDocuments.id, row.id))
      .returning({ registeredAt: fiscalDocuments.registeredAt });
    if (input.kind === 'sale' || input.kind === 'return') {
      if (input.register === 'online') {
        // The customer's copy: the online register hands out no paper. A
        // database error rolls the step back; the provider answers the
        // repeated call with the same registration.
        await this.notifier.fiscalReceipt(tx, {
          orderId: required(row.orderId, row),
          documentId: row.id,
          kind: input.kind,
          fiscalNumber: registration.fiscalNumber,
          receiptUrl: registration.receiptUrl,
          registeredAt: registered!.registeredAt!,
          amount: input.amount,
          lines: input.lines,
        });
      }
    }
    return {
      step: 'registered',
      log: () => {
        this.results.inc({
          provider: provider.name,
          register: row.register,
          kind: row.kind,
          result: 'registered',
        });
        this.logger.log(
          `Fiscal document ${row.id} (${row.kind}) registered: ${registration.fiscalNumber}`,
        );
      },
    };
  }

  /** Calls the provider with the registrar's own timeout. */
  private async call(
    provider: FiscalProvider,
    input: FiscalDocumentInput,
  ): Promise<FiscalRegistration> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        provider.register(input),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ProviderTimeoutError()),
            PROVIDER_CALL_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The person at the till of a counter document; null online. */
  private async cashierOf(
    tx: Transaction,
    row: FiscalDocument,
  ): Promise<FiscalCashier | null> {
    if (row.register === 'online' || !row.userId) return null;
    const names = await this.users.namesByIds([row.userId], tx);
    return { id: row.userId, name: names.get(row.userId) ?? '' };
  }

  /**
   * The provider's reference of the sale a return refers to. That sale has a
   * lower `seq` in the same queue (the payment completed before its refund
   * could start), so it is already registered or failed.
   */
  private async relatedProviderRef(
    tx: Transaction,
    row: FiscalDocument,
  ): Promise<string | null> {
    if (row.kind !== 'return' || !row.relatedDocumentId) return null;
    const [related] = await tx
      .select({ providerRef: fiscalDocuments.providerRef })
      .from(fiscalDocuments)
      .where(eq(fiscalDocuments.id, row.relatedDocumentId));
    return related?.providerRef ?? null;
  }

  private async retry(
    tx: Transaction,
    row: FiscalDocument,
    message: string,
    provider?: FiscalProvider,
  ): Promise<{ step: RegistrationStep; log: () => void }> {
    const attempts = row.attempts + 1;
    const delayMs = fiscalRetryDelayMs(attempts);
    await tx
      .update(fiscalDocuments)
      .set({
        attempts,
        lastError: truncate(message),
        // Database time: the due check compares with `now()` as well.
        nextAttemptAt: sql`now() + ${delayMs}::integer * interval '1 millisecond'`,
        updatedAt: sql`now()`,
      })
      .where(eq(fiscalDocuments.id, row.id));
    return {
      step: 'retry',
      log: () => {
        this.results.inc({
          provider: provider?.name ?? row.provider,
          register: row.register,
          kind: row.kind,
          result: 'retry',
        });
        this.logger.warn(
          `Fiscal document ${row.id} (${row.kind}) not registered, attempt ${attempts}, next in ${delayMs / 1000} s: ${truncate(message)}`,
        );
      },
    };
  }

  private async fail(
    tx: Transaction,
    row: FiscalDocument,
    provider: FiscalProvider,
    error: PermanentFiscalError,
  ): Promise<{ step: RegistrationStep; log: () => void }> {
    await tx
      .update(fiscalDocuments)
      .set({
        state: 'failed',
        attempts: row.attempts + 1,
        lastError: truncate(error.message),
        updatedAt: sql`now()`,
      })
      .where(eq(fiscalDocuments.id, row.id));
    return {
      step: 'failed',
      log: () => {
        this.results.inc({
          provider: provider.name,
          register: row.register,
          kind: row.kind,
          result: 'failed',
        });
        this.logger.error(
          `Fiscal document ${row.id} (${row.kind}) rejected by ${provider.name}: ${truncate(error.message)}`,
        );
      },
    };
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncate(message: string): string {
  return message.length > LAST_ERROR_MAX
    ? `${message.slice(0, LAST_ERROR_MAX - 1)}…`
    : message;
}
