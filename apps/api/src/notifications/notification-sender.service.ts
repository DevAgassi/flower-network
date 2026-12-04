import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { Counter, Registry } from '@prometheus-io/client';
import { and, eq, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  classifyMailError,
  describeMailError,
  sanitizeMailError,
} from './email.channel.js';
import {
  NOTIFICATIONS_REQUESTED_TOPIC,
  PermanentNotificationError,
} from './notification-channel.js';
import { NotificationChannels } from './notification-channels.js';
import { NotificationRenderer } from './notification-renderer.js';
import { InvalidNotificationError } from './notification-templates.js';
import type { NotificationRequestedPayload } from './notifications.service.js';
import { type Notification, notifications } from './notifications.schema.js';

/** Permanent: the outbox inbox is keyed by it. */
const SENDER_CONSUMER = 'notifications-sender';

/**
 * Delivery attempts before a notification becomes `failed`. The outbox's own
 * budget (20) is larger; this handler stops first.
 */
export const NOTIFICATION_MAX_ATTEMPTS = 8;

/** Longest `last_error` kept. */
const LAST_ERROR_MAX = 500;

type Result = 'sent' | 'retry' | 'failed';

/**
 * Delivers notifications (NTF-01): loads the row, renders the text, sends it
 * over the row's channel and records the outcome. At least once: when the
 * mail went out but marking `sent` fails, the retry sends it again.
 */
@Injectable()
export class NotificationSender {
  private readonly logger = new Logger(NotificationSender.name);
  private readonly results: Counter<'channel' | 'template' | 'result'>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly channels: NotificationChannels,
    private readonly renderer: NotificationRenderer,
    registry: Registry,
  ) {
    this.results = new Counter({
      name: 'notifications_sent_total',
      help: 'Notification delivery attempts by channel, template and result (sent, retry, failed)',
      labelNames: ['channel', 'template', 'result'],
      registers: [registry],
    });
  }

  @OnOutboxMessage(NOTIFICATIONS_REQUESTED_TOPIC, {
    consumer: SENDER_CONSUMER,
  })
  async handle(
    payload: NotificationRequestedPayload,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<void> {
    let retry: Error | undefined;
    // The row lock is held from the claim to the commit, so two deliveries of
    // the same message cannot both send: the second finds the row locked.
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(notifications)
        .where(eq(notifications.id, payload.notificationId))
        .for('update', { skipLocked: true });
      if (row) {
        if (row.status === 'pending') retry = await this.deliver(tx, row, ctx);
        else this.skipped(payload.notificationId, row.status);
        return;
      }
      const [locked] = await tx
        .select({ status: notifications.status })
        .from(notifications)
        .where(eq(notifications.id, payload.notificationId));
      if (locked?.status === 'pending') {
        // An earlier delivery the relay gave up on (publish timeout) still holds
        // the lock. Retry later instead of completing the message: if that
        // delivery fails, nothing else would ever send the row.
        retry = new Error(
          `Notification ${payload.notificationId} is being delivered by another attempt`,
        );
        return;
      }
      this.skipped(payload.notificationId, locked?.status ?? 'missing');
    });
    // Rethrown after the commit: a throw inside would roll back the attempt count.
    if (retry) throw retry;
  }

  /** Gone (retention, order deleted) or already settled: nothing to send. */
  private skipped(id: string, state: string): void {
    this.logger.debug(`Notification ${id} skipped: ${state}`);
  }

  /**
   * One attempt, inside the claiming transaction. Returns the error to rethrow
   * for a retry; undefined when the row is settled (`sent` or `failed`).
   */
  private async deliver(
    tx: Transaction,
    row: Notification,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<Error | undefined> {
    const channel = this.channels.get(row.channel);
    if (!channel) {
      await this.fail(tx, row, `Channel "${row.channel}" is not enabled`);
      return undefined;
    }
    try {
      const message = await this.renderer.render(
        row.template,
        row.variables,
        row.locale,
      );
      await channel.send({
        notificationId: row.id,
        to: row.recipient,
        ...message,
      });
    } catch (err) {
      return this.onError(tx, row, err);
    }
    await this.markSent(tx, row, ctx);
    return undefined;
  }

  private async onError(
    tx: Transaction,
    row: Notification,
    err: unknown,
  ): Promise<Error | undefined> {
    const permanent =
      err instanceof PermanentNotificationError ||
      err instanceof InvalidNotificationError ||
      classifyMailError(err) === 'permanent';
    const description =
      err instanceof InvalidNotificationError
        ? err.message
        : describeMailError(err);
    const attempt = row.attempts + 1;
    if (permanent || attempt >= NOTIFICATION_MAX_ATTEMPTS) {
      await this.fail(tx, row, description);
      return undefined;
    }
    await tx
      .update(notifications)
      .set({
        attempts: sql`${notifications.attempts} + 1`,
        lastError: description.slice(0, LAST_ERROR_MAX),
        updatedAt: new Date(),
      })
      .where(eq(notifications.id, row.id));
    this.count(row, 'retry');
    this.logger.warn(
      `Notification ${row.id} attempt ${attempt} failed, will retry`,
    );
    // The outbox logs and stores the message of what is thrown: keep the
    // address (which SMTP errors may quote) out of it.
    return sanitizeMailError(err);
  }

  /** Marks the row `failed`; the outbox message is not retried. */
  private async fail(
    tx: Transaction,
    row: Notification,
    description: string,
  ): Promise<void> {
    const updated = await tx
      .update(notifications)
      .set({
        status: 'failed',
        attempts: sql`${notifications.attempts} + 1`,
        lastError: description.slice(0, LAST_ERROR_MAX),
        updatedAt: new Date(),
      })
      .where(
        and(eq(notifications.id, row.id), eq(notifications.status, 'pending')),
      )
      .returning({ id: notifications.id });
    if (!updated.length) return;
    this.count(row, 'failed');
    this.logger.error(`Notification ${row.id} failed for good`);
  }

  private async markSent(
    tx: Transaction,
    row: Notification,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<void> {
    // The inbox record commits with the status, in the claiming transaction.
    await ctx.processInTransaction(tx, async () => {
      const now = new Date();
      const updated = await tx
        .update(notifications)
        .set({ status: 'sent', sentAt: now, updatedAt: now })
        .where(
          and(
            eq(notifications.id, row.id),
            eq(notifications.status, 'pending'),
          ),
        )
        .returning({ id: notifications.id });
      if (!updated.length) return;
      this.count(row, 'sent');
      this.logger.log(`Notification ${row.id} sent`);
    });
  }

  private count(row: Notification, result: Result): void {
    this.results.inc({
      channel: row.channel,
      template: row.template,
      result,
    });
  }
}
