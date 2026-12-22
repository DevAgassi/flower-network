/** What a channel delivers to: an email address or a phone number. */
export type AddressKind = 'email' | 'phone';

/**
 * The seam to a delivery channel (ADR-5): `email`, `sms`, `viber`. Nothing
 * outside the email channel assumes email.
 */
export interface NotificationChannel {
  /** Stored in `notifications.channel`; stable, lowercase (`email`). */
  readonly name: string;
  /** Which address of the customer it needs. */
  readonly address: AddressKind;
  /**
   * Delivers one rendered message. Throws `PermanentNotificationError` when
   * retrying cannot help (rejected address, 5xx); any other error is treated
   * as transient and retried.
   */
  send(message: OutgoingMessage): Promise<void>;
}

/** A rendered message handed to a channel. */
export interface OutgoingMessage {
  /** The notification row id: a stable reference for the channel's own logs. */
  notificationId: string;
  /** Address on the channel: an email address, or an E.164 phone number. */
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** The text of a phone message; missing when the template has none. */
  shortText?: string;
}

/** The channel will not accept this message however often it is retried. */
export class PermanentNotificationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PermanentNotificationError';
  }
}

/**
 * Injection token of the channels enabled by `NOTIFICATION_CHANNELS`, in
 * config order (an empty array when notifications are off). The
 * `NotificationChannels` registry wraps it.
 */
export const NOTIFICATION_CHANNEL_LIST = Symbol('NOTIFICATION_CHANNEL_LIST');

/** Topic of the outbox message that asks the sender to deliver a notification. */
export const NOTIFICATIONS_REQUESTED_TOPIC = 'notifications.requested';

/**
 * Retry backoff of `notifications.requested` messages: an SMTP outage lasts
 * minutes, so 8 attempts spread over about 35 minutes (30 s, doubling, 10 min cap).
 */
export const NOTIFICATION_RETRY_BACKOFF = {
  delayMs: 30_000,
  factor: 2,
  maxDelayMs: 600_000,
} as const;
